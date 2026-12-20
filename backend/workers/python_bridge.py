"""供 Fastify 后端调用的纯计算 Python 桥接子进程（无数据库依赖）。

支持两种运行模式：
1. --daemon 常驻模式：从 stdin 逐行读取 JSON 请求并持续复用内存中的
   jieba 词典、分类 TF-IDF 矩阵、SnowNLP 与 sentence-transformers 模型。
2. 单次模式：从 stdin 读取单个 JSON 请求并输出结果后退出。
"""

import base64
import json
import sys
from collections import Counter
from pathlib import Path

import jieba
import yaml


WORKERS_DIR = Path(__file__).resolve().parent
REPO_DIR = WORKERS_DIR.parent
CATEGORIES_FILE = REPO_DIR / "config" / "categories.yaml"
RECOMMEND_CONFIG_FILE = REPO_DIR / "config" / "recommend.yaml"
RESULT_PREFIX = "WORKER_RESULT="

if str(WORKERS_DIR) not in sys.path:
    sys.path.insert(0, str(WORKERS_DIR))

from model_runtime import load_sentence_model  # noqa: E402


STOPWORDS = {
    "的", "了", "是", "我", "你", "他", "她", "它", "我们", "你们", "他们",
    "这", "那", "就", "都", "也", "还", "有", "没", "在", "上", "下", "不",
    "一个", "这个", "那个", "什么", "怎么", "为什么", "因为", "所以", "然后",
    "如果", "可以", "就是", "但是", "而且", "自己", "大家", "老师", "同学",
    "这里", "那里", "这样", "那样", "时候", "现在", "已经", "还是",
    "的话", "东西", "比如说", "应该", "其实", "是不是", "那么",
}

PREFERRED_SUBTITLE_LANGUAGES = ("ai-zh", "zh-CN", "zh-Hans", "zh")

POSITIVE_WORDS = {
    "清楚", "明白", "懂了", "听懂", "有用", "详细", "感谢", "谢谢", "厉害",
    "清晰", "通俗", "易懂", "不错", "优秀", "好", "赞", "收藏", "学到了",
}

NEGATIVE_WORDS = {
    "不懂", "没听懂", "看不懂", "模糊", "错误", "不清楚", "废话", "太慢",
    "快进", "啰嗦", "不好", "差", "没用", "失望", "退钱", "别误人",
}

# 内存缓存：按文件 mtime 缓存 YAML 配置和预拟合的分类 TF-IDF 索引。
_YAML_CACHE = {}
_CLASSIFIER_CACHE = {
    "categories_mtime": None,
    "recommend_mtime": None,
    "targets": None,
    "vectorizer": None,
    "target_matrix": None,
    "thresholds": {},
    "keyword_weight": 0.5,
    "similarity_weight": 0.5,
}
_EMBEDDING_MODEL_CACHE = {}


def emit_result(result):
    """输出机器可解析的单行 JSON 结果。"""
    print(
        RESULT_PREFIX + json.dumps(result, ensure_ascii=False),
        flush=True,
    )


def get_file_mtime(path):
    """读取文件修改时间戳，文件不存在时返回 None。"""
    if not path.exists():
        return None
    return path.stat().st_mtime_ns


def load_yaml_file(path):
    """按文件 mtime 缓存 YAML 配置文件，避免每次请求重复磁盘读取与解析。"""
    key = str(path)
    mtime = get_file_mtime(path)
    if mtime is None:
        return {}

    cached = _YAML_CACHE.get(key)
    if cached is not None and cached["mtime"] == mtime:
        return cached["data"]

    data = yaml.safe_load(path.read_text(encoding="utf-8"))
    if not data:
        data = {}

    _YAML_CACHE[key] = {"mtime": mtime, "data": data}
    return data


def tokenize(text):
    """使用 jieba 分词并以空格拼接，供 TF-IDF 向量化使用。"""
    raw = text or ""
    return " ".join(jieba.lcut(raw.lower()))


def extract_text_keywords(text, top_k=20):
    """使用 jieba 提取文本关键词，并过滤通用停用词。"""
    if not text:
        return []
    try:
        import jieba.analyse

        weighted = jieba.analyse.extract_tags(text, topK=top_k, withWeight=True)
        result = []
        for word, _ in weighted:
            if word not in STOPWORDS:
                result.append(word)
        return result
    except ImportError:
        return []


def classify_sentiment(text):
    """把单条弹幕分类为正面、负面或中性。"""
    try:
        from snownlp import SnowNLP

        score = SnowNLP(text).sentiments
    except ImportError:
        positive = 0
        for word in POSITIVE_WORDS:
            if word in text:
                positive += 1
        negative = 0
        for word in NEGATIVE_WORDS:
            if word in text:
                negative += 1
        if positive > negative:
            score = 0.8
        elif negative > positive:
            score = 0.2
        else:
            score = 0.5

    if score >= 0.6:
        return "positive"
    if score <= 0.4:
        return "negative"
    return "neutral"


def handle_analyze_video_content(payload):
    """纯计算：分析弹幕情感与字幕关键词/分类提示。"""
    danmaku_contents = payload.get("danmaku_contents") or []
    subtitle_rows = payload.get("subtitle_rows") or []

    sentiment = None
    danmaku_count = len(danmaku_contents)
    if danmaku_count > 0:
        # B 站弹幕重复率高，先按文本频次聚合，仅对唯一文本各计算一次 SnowNLP。
        text_counts = Counter()
        for text in danmaku_contents:
            text_counts[text or ""] += 1

        counts = Counter()
        for unique_text, freq in text_counts.items():
            counts[classify_sentiment(unique_text)] += freq

        positive_ratio = counts["positive"] / danmaku_count
        negative_ratio = counts["negative"] / danmaku_count
        sentiment = round((positive_ratio - negative_ratio + 1) / 2, 5)

    keywords_text = None
    subtitle_count = 0
    category_hint = None
    if subtitle_rows:
        selected_rows = None
        for language in PREFERRED_SUBTITLE_LANGUAGES:
            matched = []
            for row in subtitle_rows:
                if (row.get("language") or "") == language:
                    matched.append(row)
            if matched:
                selected_rows = matched
                break
        if selected_rows is None:
            selected_rows = [subtitle_rows[0]]

        subtitle_count = len(selected_rows)
        lines = []
        for row in selected_rows:
            lines.append(row.get("content") or "")
        text = "\n".join(lines)
        keywords = extract_text_keywords(text)
        keywords_text = ",".join(keywords[:20])

        if keywords:
            categories_data = load_yaml_file(CATEGORIES_FILE)
            categories = categories_data.get("categories") or []
            best_category = None
            best_hit = 0
            for category in categories:
                if category.get("id") == "other":
                    continue
                words = category.get("keywords") or []
                hit = 0
                for kw in keywords:
                    if kw in words:
                        hit += 1
                if hit > best_hit:
                    best_hit = hit
                    best_category = category.get("name")
            category_hint = best_category

    return {
        "ok": True,
        "sentiment": sentiment,
        "danmaku_count": danmaku_count,
        "keywords": keywords_text,
        "subtitle_count": subtitle_count,
        "category_hint": category_hint,
    }


def get_cached_classifier():
    """获取或构建内存缓存的分类器 TF-IDF 矩阵，配置未变化时直接复用。"""
    from sklearn.feature_extraction.text import TfidfVectorizer

    categories_mtime = get_file_mtime(CATEGORIES_FILE)
    recommend_mtime = get_file_mtime(RECOMMEND_CONFIG_FILE)
    if (
        _CLASSIFIER_CACHE["targets"] is not None
        and _CLASSIFIER_CACHE["categories_mtime"] == categories_mtime
        and _CLASSIFIER_CACHE["recommend_mtime"] == recommend_mtime
    ):
        return _CLASSIFIER_CACHE

    categories_data = load_yaml_file(CATEGORIES_FILE)
    categories = categories_data.get("categories") or []
    thresholds = categories_data.get("thresholds") or {}
    recommend_config = load_yaml_file(RECOMMEND_CONFIG_FILE)
    classification = recommend_config.get("classification") or {}

    targets = []
    target_corpus = []
    for category in categories:
        if category.get("id") == "other":
            continue
        parts = [category.get("name", ""), category.get("description", "")]
        keywords = category.get("keywords") or []
        parts.extend(keywords)
        target_text = " ".join(parts)
        lower_keywords = []
        for word in keywords:
            lower_keywords.append(str(word).lower())
        targets.append((category, lower_keywords))
        target_corpus.append(tokenize(target_text))

    vectorizer = None
    target_matrix = None
    if target_corpus:
        vectorizer = TfidfVectorizer()
        target_matrix = vectorizer.fit_transform(target_corpus)

    _CLASSIFIER_CACHE["categories_mtime"] = categories_mtime
    _CLASSIFIER_CACHE["recommend_mtime"] = recommend_mtime
    _CLASSIFIER_CACHE["targets"] = targets
    _CLASSIFIER_CACHE["vectorizer"] = vectorizer
    _CLASSIFIER_CACHE["target_matrix"] = target_matrix
    _CLASSIFIER_CACHE["thresholds"] = thresholds
    _CLASSIFIER_CACHE["keyword_weight"] = float(
        classification.get("keyword_weight", 0.5)
    )
    _CLASSIFIER_CACHE["similarity_weight"] = float(
        classification.get("similarity_weight", 0.5)
    )
    return _CLASSIFIER_CACHE


def handle_classify_query(payload):
    """使用预拟合 TF-IDF 矩阵与关键词匹配识别学习方向大类与候选分类。"""
    from sklearn.metrics.pairwise import cosine_similarity

    query = payload.get("query") or ""
    cache = get_cached_classifier()
    targets = cache["targets"] or []
    if not targets or cache["vectorizer"] is None:
        return {
            "ok": True,
            "category": {
                "id": "other",
                "name": "其他学习",
                "confidence": 0.0,
                "level": "low",
            },
            "candidates": [],
        }

    query_vector = cache["vectorizer"].transform([tokenize(query)])
    similarities = cosine_similarity(query_vector, cache["target_matrix"]).flatten()

    keyword_weight = cache["keyword_weight"]
    similarity_weight = cache["similarity_weight"]
    thresholds = cache["thresholds"]

    scored = []
    query_lower = query.lower()
    for (category, lower_keywords), similarity in zip(targets, similarities):
        hits = 0
        for word in lower_keywords:
            if word in query_lower:
                hits += 1
        denominator = len(lower_keywords)
        if denominator < 1:
            denominator = 1
        keyword_score = min(hits / denominator, 1.0)
        score = keyword_weight * keyword_score + similarity_weight * float(
            similarity
        )
        scored.append((category, score))

    scored.sort(key=lambda item: item[1], reverse=True)

    top_category, top_score = scored[0]
    second_score = 0.0
    if len(scored) > 1:
        second_score = scored[1][1]

    diff = top_score - second_score
    high_diff = float(thresholds.get("high_confidence_diff", 0.25))
    low_score = float(thresholds.get("low_confidence_score", 0.30))

    if diff > high_diff:
        level = "high"
    elif top_score >= low_score:
        level = "medium"
    else:
        level = "low"

    category_result = {
        "id": top_category.get("id"),
        "name": top_category.get("name"),
        "confidence": round(top_score, 4),
        "level": level,
    }
    candidates = []
    for cat, _ in scored[:3]:
        candidates.append({"id": cat.get("id"), "name": cat.get("name")})

    return {
        "ok": True,
        "category": category_result,
        "candidates": candidates,
    }


def get_cached_embedding_model(model_name):
    """在常驻进程内存中复用已加载的 sentence-transformers 模型。"""
    if model_name in _EMBEDDING_MODEL_CACHE:
        return _EMBEDDING_MODEL_CACHE[model_name]
    model = load_sentence_model(model_name)
    _EMBEDDING_MODEL_CACHE[model_name] = model
    return model


def calibrate_embedding_score(
    raw_score,
    score_min=0.40,
    score_max=0.80,
):
    """把 BGE 余弦相似度校准到 0 到 1，拉开相关与不相关视频的差距。"""
    clamped = max(0.0, min(float(raw_score), 1.0))
    if score_max <= score_min:
        return clamped
    calibrated = (clamped - score_min) / (score_max - score_min)
    return max(0.0, min(calibrated, 1.0))


def compute_embedding_similarity(
    query,
    video_text,
    existing_embedding_base64,
    existing_dimension,
    model_name,
    score_min=0.40,
    score_max=0.80,
):
    """纯计算：利用传入缓存向量或新生成的向量计算余弦相似度。"""
    model = get_cached_embedding_model(model_name)
    if model is None:
        return None, None, 0

    try:
        import numpy as np

        vector = None
        new_embedding_base64 = None
        new_dimension = 0

        if existing_embedding_base64:
            raw_bytes = base64.b64decode(existing_embedding_base64)
            candidate = np.frombuffer(raw_bytes, dtype="float32")
            if not existing_dimension or len(candidate) == int(existing_dimension):
                vector = candidate

        if vector is None:
            if not video_text:
                return None, None, 0
            video_embedding = model.encode(
                [video_text],
                normalize_embeddings=True,
                convert_to_numpy=True,
            )
            if video_embedding.ndim == 2:
                video_embedding = video_embedding[0]
            vector = video_embedding.astype("float32")
            new_embedding_base64 = base64.b64encode(vector.tobytes()).decode("ascii")
            new_dimension = int(vector.shape[0])

        query_embedding = model.encode(
            [query],
            normalize_embeddings=True,
            convert_to_numpy=True,
        )
        if query_embedding.ndim == 2:
            query_embedding = query_embedding[0]

        raw_score = float(np.dot(query_embedding, vector))
        score = calibrate_embedding_score(
            raw_score,
            score_min=score_min,
            score_max=score_max,
        )
        return score, new_embedding_base64, new_dimension
    except Exception as exc:
        print(f"查询向量生成失败，回退到 TF-IDF：{exc}", file=sys.stderr)
        return None, None, 0


def compute_tfidf_similarity(query, video_text):
    """使用 TF-IDF 计算查询词与视频文本的余弦相似度。"""
    from sklearn.feature_extraction.text import TfidfVectorizer
    from sklearn.metrics.pairwise import cosine_similarity

    if not video_text:
        return 0.0

    corpus = [tokenize(query), tokenize(video_text)]
    vectorizer = TfidfVectorizer()
    try:
        matrix = vectorizer.fit_transform(corpus)
        return float(cosine_similarity(matrix[0:1], matrix[1:]).flatten()[0])
    except ValueError:
        return 0.0


def handle_compute_relevance(payload):
    """纯计算：返回视频与查询词的匹配度分及可选的新向量。"""
    query = payload.get("query") or ""
    video_text = payload.get("video_text") or ""
    existing_embedding_base64 = payload.get("existing_embedding_base64")
    existing_dimension = int(payload.get("existing_dimension") or 0)

    if not query or not video_text:
        return {"ok": True, "relevance_score": 0.0}

    recommend_config = load_yaml_file(RECOMMEND_CONFIG_FILE)
    similarity_config = recommend_config.get("similarity") or {}
    method = similarity_config.get("method", "tfidf")

    score = None
    new_embedding_base64 = None
    new_dimension = 0

    if method == "embedding":
        model_name = similarity_config.get(
            "model_name",
            "BAAI/bge-small-zh-v1.5",
        )
        try:
            score_min = float(similarity_config.get("embedding_score_min", 0.40))
        except (TypeError, ValueError):
            score_min = 0.40
        try:
            score_max = float(similarity_config.get("embedding_score_max", 0.80))
        except (TypeError, ValueError):
            score_max = 0.80
        score, new_embedding_base64, new_dimension = compute_embedding_similarity(
            query,
            video_text,
            existing_embedding_base64,
            existing_dimension,
            model_name,
            score_min=score_min,
            score_max=score_max,
        )

    if score is None:
        score = compute_tfidf_similarity(query, video_text)

    response = {"ok": True, "relevance_score": round(float(score), 4)}
    if new_embedding_base64:
        response["new_embedding_base64"] = new_embedding_base64
        response["new_dimension"] = new_dimension
    return response


def dispatch_request(request):
    """按 action 分发请求并返回字典结果。"""
    action = request.get("action")
    payload = request.get("payload") or {}

    if action == "analyze_video_content":
        return handle_analyze_video_content(payload)
    if action == "classify_query":
        return handle_classify_query(payload)
    if action == "compute_relevance":
        return handle_compute_relevance(payload)
    if action == "ping":
        return {"ok": True, "pong": True}
    if action == "warmup":
        try:
            from snownlp import SnowNLP

            SnowNLP("测试文本").sentiments
        except Exception:
            pass
        recommend_config = load_yaml_file(RECOMMEND_CONFIG_FILE)
        similarity_config = recommend_config.get("similarity") or {}
        if similarity_config.get("method", "tfidf") == "embedding":
            model_name = similarity_config.get(
                "model_name",
                "BAAI/bge-small-zh-v1.5",
            )
            get_cached_embedding_model(model_name)
        return {"ok": True, "warmed": True}

    return {
        "ok": False,
        "error_code": "unknown_action",
        "error": f"不支持的桥接操作：{action}",
    }


def run_daemon():
    """常驻循环：逐行读取 JSON 请求并回传带 id 的 WORKER_RESULT。"""
    # 启动时仅预热 jieba 与分类器索引，避免阻塞首次分类查询；SnowNLP 在 warmup 或首次分析时加载。
    jieba.initialize()
    get_cached_classifier()

    for raw_line in sys.stdin:
        line = raw_line.strip()
        if not line:
            continue

        req_id = None
        try:
            request = json.loads(line)
            req_id = request.get("id")
            result = dispatch_request(request)
        except Exception as exc:
            result = {
                "ok": False,
                "error_code": "bridge_exception",
                "error": f"桥接执行异常：{type(exc).__name__}: {exc}",
            }

        if req_id is not None:
            result["id"] = req_id
        emit_result(result)

    return 0


def main():
    """根据命令行参数选择常驻模式或单次执行模式。"""
    if "--daemon" in sys.argv:
        return run_daemon()

    raw_input = sys.stdin.read()
    try:
        request = json.loads(raw_input)
    except json.JSONDecodeError as exc:
        emit_result(
            {
                "ok": False,
                "error_code": "invalid_json",
                "error": f"桥接参数解析失败：{exc}",
            }
        )
        return 2

    result = dispatch_request(request)
    emit_result(result)
    if result.get("ok"):
        return 0
    return 1


if __name__ == "__main__":
    raise SystemExit(main())
