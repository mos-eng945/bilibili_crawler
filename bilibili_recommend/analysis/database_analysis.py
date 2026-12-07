"""Analyze all videos stored in MySQL and persist reusable scores."""

import math
import statistics
import sys
from collections import Counter
from pathlib import Path

import pymysql
import yaml
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.metrics.pairwise import cosine_similarity


DATABASE_DIR = Path(__file__).resolve().parents[1] / "database"
sys.path.insert(0, str(DATABASE_DIR))

from config import MYSQL_CONFIG  # noqa: E402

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
    """从 `categories.yaml` 读取分类名称到关键词列表的映射。"""
    data = yaml.safe_load(CATEGORIES_FILE.read_text(encoding="utf-8"))
    return {
        category.get("name"): category.get("keywords") or []
        for category in data.get("categories", [])
        if category.get("id") != "other"
    }


CATEGORY_KEYWORDS = load_category_keywords()


def load_recommend_config():
    """读取推荐阶段的分类、评论质量和标签一致度配置。"""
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


VIDEO_SCORES_DDL = """
CREATE TABLE IF NOT EXISTS video_scores (
    bvid            VARCHAR(32) PRIMARY KEY,
    popularity      DECIMAL(8, 5) NULL,
    sentiment       DECIMAL(8, 5) NULL,
    comment_quality DECIMAL(8, 5) NULL,
    tag_consistency DECIMAL(8, 5) NULL,
    tag_consistency_level VARCHAR(16) DEFAULT '',
    danmaku_count   INT DEFAULT 0,
    comment_count   INT DEFAULT 0,
    subtitle_count  INT DEFAULT 0,
    keywords        TEXT NULL,
    category_hint   VARCHAR(64) NULL,
    updated_at      DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
"""


VIDEO_SCORES_MIGRATION_COLUMNS = {
    "tag_consistency": (
        "ADD COLUMN tag_consistency DECIMAL(8, 5) NULL"
    ),
    "tag_consistency_level": (
        "ADD COLUMN tag_consistency_level VARCHAR(16) DEFAULT ''"
    ),
}


def ensure_video_scores_columns(cursor):
    """为已存在的 video_scores 表补齐新增列，保持旧数据可继续使用。"""
    cursor.execute(
        """
        SELECT COLUMN_NAME
        FROM information_schema.COLUMNS
        WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'video_scores'
        """
    )
    existing_columns = {row[0].lower() for row in cursor.fetchall()}
    for column_name, ddl in VIDEO_SCORES_MIGRATION_COLUMNS.items():
        if column_name not in existing_columns:
            cursor.execute(f"ALTER TABLE video_scores {ddl}")


def get_connection():
    """创建并返回一个 MySQL 连接。"""
    return pymysql.connect(**MYSQL_CONFIG)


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
        label = "positive"
    elif score <= 0.4:
        label = "negative"
    else:
        label = "neutral"
    return label


def analyze_danmaku(bvid, cursor):
    """计算视频弹幕的归一化情感得分和弹幕数量。"""
    cursor.execute(
        "SELECT content FROM danmaku WHERE bvid = %s",
        (bvid,),
    )
    rows = cursor.fetchall()
    if not rows:
        return None, 0

    counts = Counter(classify_sentiment(row[0] or "") for row in rows)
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


def analyze_comments(bvid, cursor):
    """计算评论平均质量分、数量和评论高频关键词。"""
    cursor.execute(
        "SELECT message, like_count FROM comments WHERE bvid = %s",
        (bvid,),
    )
    rows = cursor.fetchall()
    valid_rows = [
        (row[0] or "", int(row[1] or 0))
        for row in rows
        if (row[0] or "").strip()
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


def analyze_subtitles(bvid, cursor):
    """选择一种优先语言提取字幕关键词，并返回字幕数量和分类提示。"""
    cursor.execute(
        "SELECT language, content FROM subtitles WHERE bvid = %s",
        (bvid,),
    )
    rows = cursor.fetchall()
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
    tag_text = " ".join(tag for tag in tags if tag)
    content_text = " ".join((content_text or "").replace(",", " ").split())
    if not tag_text or not content_text:
        return None, ""

    documents = [tag_text, content_text]
    vectorizer = TfidfVectorizer(analyzer="word", token_pattern=r"(?u)\S+")
    matrix = vectorizer.fit_transform(documents)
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
    """重建 `video_scores` 表，并为所有视频计算评分和分析结果。"""
    recommend_config = load_recommend_config()
    tag_config = recommend_config.get("tag_consistency", {})

    connection = get_connection()
    try:
        with connection.cursor() as cursor:
            cursor.execute(VIDEO_SCORES_DDL)
            ensure_video_scores_columns(cursor)

            cursor.execute(
                """
                SELECT bvid, view_count, like_count, favorite_count, danmaku_count
                FROM videos
                """
            )
            videos = cursor.fetchall()

            for index, video in enumerate(videos, start=1):
                bvid, view, like, favorite, danmaku = video
                cursor.execute(
                    "SELECT tag FROM video_tags WHERE bvid = %s",
                    (bvid,),
                )
                tags = [row[0] for row in cursor.fetchall()]

                popularity = normalize_popularity(view, like, favorite, danmaku)
                sentiment, danmaku_count = analyze_danmaku(bvid, cursor)
                (
                    comment_score,
                    comment_count,
                    comment_keywords,
                ) = analyze_comments(bvid, cursor)
                keywords, subtitle_count, category_hint = analyze_subtitles(
                    bvid, cursor
                )
                content_text = " ".join(
                    part
                    for part in [comment_keywords or "", keywords or ""]
                    if part
                )
                tag_consistency, tag_level = analyze_tag_consistency(
                    tags, content_text, tag_config
                )

                cursor.execute(
                    """
                    INSERT INTO video_scores (
                        bvid, popularity, sentiment, comment_quality,
                        tag_consistency, tag_consistency_level,
                        danmaku_count, comment_count, subtitle_count,
                        keywords, category_hint
                    )
                    VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
                    AS new
                    ON DUPLICATE KEY UPDATE
                        popularity = new.popularity,
                        sentiment = new.sentiment,
                        comment_quality = new.comment_quality,
                        tag_consistency = new.tag_consistency,
                        tag_consistency_level = new.tag_consistency_level,
                        danmaku_count = new.danmaku_count,
                        comment_count = new.comment_count,
                        subtitle_count = new.subtitle_count,
                        keywords = new.keywords,
                        category_hint = new.category_hint
                    """,
                    (
                        bvid,
                        round(popularity, 5),
                        sentiment,
                        comment_score,
                        tag_consistency,
                        tag_level,
                        danmaku_count,
                        comment_count,
                        subtitle_count,
                        keywords,
                        category_hint,
                    ),
                )

                if index % 10 == 0 or index == len(videos):
                    print(f"已处理 {index}/{len(videos)} 个视频")

        connection.commit()
    finally:
        connection.close()

    print("全库分析完成，结果已写入 video_scores 表。")


if __name__ == "__main__":
    main()

