"""供 Fastify 后端调用的 Python 桥接子进程。

支持两种运行模式：
1. --daemon 常驻模式：从 stdin 逐行读取 JSON 请求并持续复用内存中的
   jieba 词典、分类 TF-IDF 矩阵、sentence-transformers 模型与数据库连接池。
2. 单次模式：从 stdin 读取单个 JSON 请求并输出结果后退出。
"""

import json
import sys
from pathlib import Path

import jieba
import yaml


REPO_DIR = Path(__file__).resolve().parents[1]
DATABASE_DIR = REPO_DIR / "database"
ANALYSIS_DIR = REPO_DIR / "analysis"
CATEGORIES_FILE = REPO_DIR / "config" / "categories.yaml"
RECOMMEND_CONFIG_FILE = REPO_DIR / "config" / "recommend.yaml"
RESULT_PREFIX = "WORKER_RESULT="

# 确保优先加载当前仓库内的 database/analysis/models 模块。
for module_dir in (REPO_DIR, DATABASE_DIR, ANALYSIS_DIR):
    value = str(module_dir)
    if value in sys.path:
        sys.path.remove(value)
for module_dir in (REPO_DIR, DATABASE_DIR, ANALYSIS_DIR):
    sys.path.insert(0, str(module_dir))

import build_video_categories as category_builder  # noqa: E402
import build_video_texts as text_builder  # noqa: E402
import database_analysis  # noqa: E402
import import_video_files  # noqa: E402
import import_videos  # noqa: E402
from model_runtime import load_sentence_model  # noqa: E402
from models import UpInfo, Video, VideoEmbedding, VideoText  # noqa: E402
from session import get_session  # noqa: E402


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


def persist_crawl_into_session(session, bvid, requested_parts, include_info, result):
    """把采集结果写入当前数据库事务，不在这里提交。"""
    parts_data = result.get("parts") or {}
    persisted = []
    info_data = parts_data.get("info") or {}
    info_path = info_data.get("path")
    if info_path and ("info" in requested_parts or include_info):
        import_videos.import_video_info(Path(info_path), session)
        persisted.append("info")

    if "comments" in requested_parts and "comments" in parts_data:
        paths = (parts_data.get("comments") or {}).get("paths") or []
        if not paths:
            raise RuntimeError("评论采集未生成 CSV 文件")
        import_video_files.import_comments(Path(paths[0]), bvid, session)
        persisted.append("comments")

    if "danmaku" in requested_parts and "danmaku" in parts_data:
        paths = (parts_data.get("danmaku") or {}).get("paths") or []
        for file_path in paths:
            import_video_files.import_danmaku(Path(file_path), bvid, session)
        persisted.append("danmaku")

    if "subtitles" in requested_parts and "subtitles" in parts_data:
        paths = (parts_data.get("subtitles") or {}).get("paths") or []
        for file_path in paths:
            import_video_files.import_subtitle(Path(file_path), bvid, session)
        persisted.append("subtitles")
    return persisted


def analyze_video_into_session(session, bvid):
    """在当前数据库事务中完成单视频评分、文本和分类。"""
    video = session.get(Video, bvid)
    if not video:
        raise RuntimeError(f"视频 {bvid} 尚未入库，无法分析")
    database_analysis.analyze_bvid(bvid, session)
    session.flush()
    text_builder.build_bvid(bvid, session)
    session.flush()
    category_builder.build_bvid(bvid, session)
    session.flush()


def handle_persist_crawl(payload):
    """把单视频采集生成的 CSV 文件事务性写入 MySQL。"""
    bvid = payload.get("bvid") or ""
    requested_parts = payload.get("requested_parts") or []
    include_info = bool(payload.get("include_info"))
    result = payload.get("result") or {}

    session = get_session()
    try:
        persisted = persist_crawl_into_session(
            session,
            bvid,
            requested_parts,
            include_info,
            result,
        )
        session.commit()
        return {"ok": True, "persisted": persisted}
    except Exception as exc:
        session.rollback()
        return {
            "ok": False,
            "error_code": "persist_failed",
            "error": f"视频 {bvid} 数据入库失败：{type(exc).__name__}: {exc}",
        }
    finally:
        session.close()


def handle_persist_and_analyze(payload):
    """在同一事务中完成采集入库和单视频分析，取消时整体回滚。"""
    bvid = payload.get("bvid") or ""
    requested_parts = payload.get("requested_parts") or []
    include_info = bool(payload.get("include_info"))
    result = payload.get("result") or {}

    session = get_session()
    try:
        persisted = persist_crawl_into_session(
            session,
            bvid,
            requested_parts,
            include_info,
            result,
        )
        analyze_video_into_session(session, bvid)
        session.commit()
        return {"ok": True, "persisted": persisted}
    except Exception as exc:
        session.rollback()
        return {
            "ok": False,
            "error_code": "persist_analyze_failed",
            "error": f"视频 {bvid} 入库分析失败：{type(exc).__name__}: {exc}",
        }
    finally:
        session.close()


def handle_persist_up(payload):
    """把 UP 主基础信息与视频列表写入 MySQL。"""
    mid = int(payload.get("mid") or 0)
    up_name = payload.get("up_name") or ""
    face_url = payload.get("face_url") or ""
    follower_count = int(payload.get("follower_count") or 0)
    rows = payload.get("videos") or []

    session = get_session()
    try:
        if not face_url:
            existing_up = session.get(UpInfo, mid)
            if existing_up and existing_up.face_url:
                face_url = existing_up.face_url

        up_row = session.get(UpInfo, mid)
        if not up_row:
            up_row = UpInfo(mid=mid)
            session.add(up_row)
        up_row.up_name = up_name
        up_row.face_url = face_url
        up_row.follower_count = follower_count

        for row in rows:
            normalized = import_videos.normalize_list_row(row)
            if not normalized:
                continue
            video, up, tags = normalized
            import_videos.upsert_video(session, video)
            import_videos.upsert_up(session, up)
            import_videos.upsert_tags(session, video["bvid"], tags)

        session.commit()
        return {
            "ok": True,
            "face_url": face_url,
        }
    except Exception as exc:
        session.rollback()
        return {
            "ok": False,
            "error_code": "persist_up_failed",
            "error": f"UP 主视频写入数据库失败：{exc}",
        }
    finally:
        session.close()


def handle_analyze_video(payload):
    """为单个已入库视频执行评分、文本和分类。"""
    bvid = payload.get("bvid") or ""
    session = get_session()
    try:
        video = session.get(Video, bvid)
        if not video:
            return {
                "ok": False,
                "error_code": "video_not_found",
                "error": f"视频 {bvid} 尚未入库，无法分析",
            }

        try:
            analyze_video_into_session(session, bvid)
            session.commit()
        except Exception as exc:
            session.rollback()
            return {
                "ok": False,
                "error_code": "analysis_failed",
                "error": f"视频 {bvid} 分析失败：{type(exc).__name__}: {exc}",
            }

        return {"ok": True}
    finally:
        session.close()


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
    bvid,
    model_name,
    session,
    score_min=0.40,
    score_max=0.80,
):
    """使用或补建视频语义向量，再计算并校准查询词相关度。"""
    model = get_cached_embedding_model(model_name)
    if model is None:
        return None

    try:
        import numpy as np

        row = session.get(VideoEmbedding, bvid)
        vector = None
        if row and row.embedding:
            candidate = np.frombuffer(row.embedding, dtype="float32")
            if not row.dimension or len(candidate) == int(row.dimension):
                vector = candidate

        if vector is None:
            text_row = session.get(VideoText, bvid)
            if not text_row or not text_row.video_text:
                return None
            video_embedding = model.encode(
                [text_row.video_text],
                normalize_embeddings=True,
                convert_to_numpy=True,
            )
            if video_embedding.ndim == 2:
                video_embedding = video_embedding[0]
            vector = video_embedding.astype("float32")
            if not row:
                row = VideoEmbedding()
                session.add(row)
            row.bvid = bvid
            row.embedding = vector.tobytes()
            row.dimension = int(vector.shape[0])
            session.commit()

        query_embedding = model.encode(
            [query],
            normalize_embeddings=True,
            convert_to_numpy=True,
        )
        if query_embedding.ndim == 2:
            query_embedding = query_embedding[0]

        raw_score = float(np.dot(query_embedding, vector))
        return calibrate_embedding_score(
            raw_score,
            score_min=score_min,
            score_max=score_max,
        )
    except Exception as exc:
        print(f"查询向量生成失败，回退到 TF-IDF：{exc}")
        return None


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
    """计算指定视频与查询词的匹配度分。"""
    bvid = payload.get("bvid") or ""
    query = payload.get("query") or ""
    if not bvid or not query:
        return {"ok": True, "relevance_score": 0.0}

    session = get_session()
    try:
        video = session.get(Video, bvid)
        if not video:
            return {"ok": True, "relevance_score": 0.0}

        text_row = session.get(VideoText, bvid)
        video_text = ""
        if text_row and text_row.video_text:
            video_text = text_row.video_text
        elif video.title:
            video_text = video.title

        recommend_config = load_yaml_file(RECOMMEND_CONFIG_FILE)
        similarity_config = recommend_config.get("similarity") or {}
        method = similarity_config.get("method", "tfidf")

        score = None
        if method == "embedding":
            model_name = similarity_config.get(
                "model_name",
                "BAAI/bge-small-zh-v1.5",
            )
            try:
                score_min = float(
                    similarity_config.get("embedding_score_min", 0.40)
                )
            except (TypeError, ValueError):
                score_min = 0.40
            try:
                score_max = float(
                    similarity_config.get("embedding_score_max", 0.80)
                )
            except (TypeError, ValueError):
                score_max = 0.80
            score = compute_embedding_similarity(
                query,
                bvid,
                model_name,
                session,
                score_min=score_min,
                score_max=score_max,
            )

        if score is None:
            score = compute_tfidf_similarity(query, video_text)

        return {"ok": True, "relevance_score": round(float(score), 4)}
    finally:
        session.close()


def dispatch_request(request):
    """按 action 分发请求并返回字典结果。"""
    action = request.get("action")
    payload = request.get("payload") or {}

    if action == "persist_crawl":
        return handle_persist_crawl(payload)
    if action == "persist_and_analyze":
        return handle_persist_and_analyze(payload)
    if action == "persist_up":
        return handle_persist_up(payload)
    if action == "analyze_video":
        return handle_analyze_video(payload)
    if action == "classify_query":
        return handle_classify_query(payload)
    if action == "compute_relevance":
        return handle_compute_relevance(payload)
    if action == "ping":
        return {"ok": True, "pong": True}
    if action == "warmup":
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
    # 启动时预热 jieba 与分类器索引，让首次请求即可毫秒级响应。
    jieba.initialize()
    get_cached_classifier()
    try:
        from snownlp import SnowNLP

        SnowNLP("测试文本").sentiments
    except Exception:
        pass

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
