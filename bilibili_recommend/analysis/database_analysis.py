"""Analyze all videos stored in MySQL and persist reusable scores with SQLModel."""

import math
import statistics
import sys
from collections import Counter
from pathlib import Path

import yaml
from sqlmodel import select


DATABASE_DIR = Path(__file__).resolve().parents[1] / "database"
sys.path.insert(0, str(DATABASE_DIR))

from models import Comment, Danmaku, Subtitle, Video, VideoScore, VideoTag  # noqa: E402
from session import create_tables, get_session  # noqa: E402


CATEGORIES_FILE = (
    Path(__file__).resolve().parents[1] / "config" / "categories.yaml"
)
RECOMMEND_CONFIG_FILE = (
    Path(__file__).resolve().parents[1] / "config" / "recommend.yaml"
)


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


def load_category_keywords():
    """从 categories.yaml 读取分类名称到关键词列表的映射。"""
    data = yaml.safe_load(CATEGORIES_FILE.read_text(encoding="utf-8"))
    return {
        category.get("name"): category.get("keywords") or []
        for category in data.get("categories", [])
        if category.get("id") != "other"
    }


CATEGORY_KEYWORDS = load_category_keywords()


def load_recommend_config():
    """读取推荐阶段的标签一致度配置。"""
    if not RECOMMEND_CONFIG_FILE.exists():
        return {}
    return yaml.safe_load(RECOMMEND_CONFIG_FILE.read_text(encoding="utf-8")) or {}


def extract_text_keywords(text, top_k=20):
    """使用 jieba 提取文本关键词，并过滤通用停用词。"""
    if not text:
        return []
    try:
        import jieba.analyse

        weighted = jieba.analyse.extract_tags(text, topK=top_k, withWeight=True)
        return [word for word, _ in weighted if word not in STOPWORDS]
    except ImportError:
        return []


def normalize_popularity(view, like, favorite, danmaku):
    """把播放、点赞、收藏和弹幕数据归一化成 0 到 1 的热度分。"""
    view_score = min(math.log10(view + 1) / 6.0, 1.0) * 100
    like_rate = like / view if view else 0
    favorite_rate = favorite / view if view else 0
    like_score = min(like_rate * 40, 1.0) * 100
    favorite_score = min(favorite_rate * 20, 1.0) * 100
    danmaku_score = min(math.log10(danmaku + 1) / 4.0, 1.0) * 100
    return (
        0.40 * view_score
        + 0.25 * like_score
        + 0.20 * favorite_score
        + 0.15 * danmaku_score
    ) / 100.0


def classify_sentiment(text):
    """把单条弹幕分类为正面、负面或中性。"""
    try:
        from snownlp import SnowNLP

        score = SnowNLP(text).sentiments
    except ImportError:
        positive = sum(1 for word in POSITIVE_WORDS if word in text)
        negative = sum(1 for word in NEGATIVE_WORDS if word in text)
        score = 0.8 if positive > negative else 0.2 if negative > positive else 0.5

    if score >= 0.6:
        return "positive"
    if score <= 0.4:
        return "negative"
    return "neutral"


def analyze_danmaku(bvid, session):
    """计算视频弹幕的归一化情感得分和弹幕数量。"""
    rows = session.exec(
        select(Danmaku.content).where(Danmaku.bvid == bvid)
    ).all()
    if not rows:
        return None, 0
    counts = Counter(classify_sentiment(row or "") for row in rows)
    total = len(rows)
    positive_ratio = counts["positive"] / total
    negative_ratio = counts["negative"] / total
    sentiment = (positive_ratio - negative_ratio + 1) / 2
    return round(sentiment, 5), total


def comment_quality(message, like_count):
    """根据文本长度、点赞、信息量和垃圾惩罚计算评论质量分。"""
    text = message or ""
    length_score = min(len(text) / 50.0, 1.0)
    like_score = min(like_count / 20.0, 1.0)
    info_words = {
        "为什么", "怎么", "如何", "请问", "建议", "注意", "总结",
        "知识点", "公式", "概念", "讲解", "学到", "推导",
    }
    question_words = {"为什么", "怎么", "如何", "请问", "吗", "?", "？"}
    spam_words = {"加微信", "加群", "QQ", "链接", "http", "广告", "兼职"}
    info_score = 1.0 if any(word in text for word in info_words) else 0.5
    question_score = 1.0 if any(word in text for word in question_words) else 0.0
    spam_penalty = 1.0 if any(word in text for word in spam_words) else 0.0
    score = (
        0.30 * length_score
        + 0.20 * like_score
        + 0.25 * info_score
        + 0.15 * question_score
        - 0.10 * spam_penalty
    )
    return max(0.0, min(score, 1.0))


def analyze_comments(bvid, session):
    """计算评论平均质量分、数量和评论高频关键词。"""
    rows = session.exec(
        select(Comment.message, Comment.like_count).where(Comment.bvid == bvid)
    ).all()
    valid_rows = [
        (message or "", int(like_count or 0))
        for message, like_count in rows
        if (message or "").strip()
    ]
    if not valid_rows:
        return None, 0, None
    scores = [
        comment_quality(message, like_count)
        for message, like_count in valid_rows
    ]
    comment_text = " ".join(message for message, _ in valid_rows)
    keywords = extract_text_keywords(comment_text)
    return (
        round(statistics.mean(scores), 5),
        len(scores),
        ",".join(keywords),
    )


def analyze_subtitles(bvid, session):
    """选择一种优先语言提取字幕关键词，并返回字幕数量和分类提示。"""
    rows = session.exec(
        select(Subtitle.language, Subtitle.content).where(Subtitle.bvid == bvid)
    ).all()
    if not rows:
        return None, 0, None

    selected_rows = None
    for language in PREFERRED_SUBTITLE_LANGUAGES:
        matched = [row for row in rows if (row[0] or "") == language]
        if matched:
            selected_rows = matched
            break
    if selected_rows is None:
        selected_rows = [rows[0]]

    text = "\n".join(row[1] or "" for row in selected_rows)
    keywords = extract_text_keywords(text)

    category_hint = None
    if keywords:
        scores = {}
        for category, words in CATEGORY_KEYWORDS.items():
            hit = sum(1 for keyword in keywords if keyword in words)
            if hit:
                scores[category] = hit
        if scores:
            category_hint = max(scores, key=scores.get)

    return ",".join(keywords[:20]), len(selected_rows), category_hint


def analyze_tag_consistency(tags, content_text, config):
    """计算标签文本与评论/字幕关键词的 TF-IDF 余弦相似度。"""
    from sklearn.feature_extraction.text import TfidfVectorizer
    from sklearn.metrics.pairwise import cosine_similarity

    tag_text = " ".join(tag for tag in tags if tag)
    content_text = " ".join((content_text or "").replace(",", " ").split())
    if not tag_text or not content_text:
        return None, ""
    vectorizer = TfidfVectorizer(analyzer="word", token_pattern=r"(?u)\S+")
    matrix = vectorizer.fit_transform([tag_text, content_text])
    similarity = float(cosine_similarity(matrix[0:1], matrix[1:])[0][0])

    normal_threshold = float(config.get("normal_threshold", 0.25))
    low_threshold = float(config.get("low_threshold", 0.15))
    if similarity >= normal_threshold:
        level = "normal"
    elif similarity >= low_threshold:
        level = "low"
    else:
        level = "high_risk"
    return round(similarity, 5), level


def main():
    """重建 video_scores 表，并为所有视频计算评分和分析结果。"""
    create_tables()
    recommend_config = load_recommend_config()
    tag_config = recommend_config.get("tag_consistency", {})

    session = get_session()
    try:
        videos = session.exec(select(Video)).all()
        for index, video in enumerate(videos, start=1):
            bvid = video.bvid
            tags = session.exec(
                select(VideoTag.tag).where(VideoTag.bvid == bvid)
            ).all()
            popularity = normalize_popularity(
                video.view_count,
                video.like_count,
                video.favorite_count,
                video.danmaku_count,
            )
            sentiment, danmaku_count = analyze_danmaku(bvid, session)
            comment_score, comment_count, comment_keywords = analyze_comments(
                bvid, session
            )
            keywords, subtitle_count, category_hint = analyze_subtitles(
                bvid, session
            )
            content_text = " ".join(
                part
                for part in [comment_keywords or "", keywords or ""]
                if part
            )
            tag_consistency, tag_level = analyze_tag_consistency(
                tags, content_text, tag_config
            )

            score = session.get(VideoScore, bvid)
            if not score:
                score = VideoScore()
                session.add(score)
            score.bvid = bvid
            score.popularity = round(popularity, 5)
            score.sentiment = sentiment
            score.comment_quality = comment_score
            score.tag_consistency = tag_consistency
            score.tag_consistency_level = tag_level
            score.danmaku_count = danmaku_count
            score.comment_count = comment_count
            score.subtitle_count = subtitle_count
            score.keywords = keywords
            score.category_hint = category_hint

            if index % 10 == 0 or index == len(videos):
                print(f"已处理 {index}/{len(videos)} 个视频")
        session.commit()
    finally:
        session.close()

    print("全库分析完成，结果已写入 video_scores 表。")


if __name__ == "__main__":
    main()
