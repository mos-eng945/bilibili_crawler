"""Recommendation, category and video endpoints backed by SQLModel."""

from datetime import datetime
from pathlib import Path
from typing import Literal

import jieba
import yaml
from fastapi import APIRouter, Depends, HTTPException, Path as ApiPath, Query
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from pydantic import BaseModel, Field
from sqlmodel import Session, select

import database
import security
from models import (
    Comment,
    Danmaku,
    SearchHistory,
    Subtitle,
    UpInfo,
    User,
    Video,
    VideoCategory,
    VideoEmbedding,
    VideoScore,
    VideoTag,
    VideoText,
)


router = APIRouter(prefix="/api", tags=["recommend"])
optional_bearer_scheme = HTTPBearer(auto_error=False)

CATEGORIES_FILE = Path(__file__).resolve().parents[1] / "config" / "categories.yaml"
RECOMMEND_CONFIG_FILE = (
    Path(__file__).resolve().parents[1] / "config" / "recommend.yaml"
)


def load_recommend_config():
    """读取推荐阶段的分类、评论质量和标签一致度配置。"""
    if not RECOMMEND_CONFIG_FILE.exists():
        return {}
    return yaml.safe_load(RECOMMEND_CONFIG_FILE.read_text(encoding="utf-8")) or {}


RECOMMEND_CONFIG = load_recommend_config()


def config_float(section, key, default):
    """从推荐配置中读取指定小节的浮点数配置项。"""
    return float(RECOMMEND_CONFIG.get(section, {}).get(key, default))


class Weights(BaseModel):
    """推荐综合分的四项权重配置。"""

    semantic_similarity: float = Field(
        config_float("weights", "semantic_similarity", 0.5),
        ge=0,
        le=1,
    )
    popularity: float = Field(
        config_float("weights", "popularity", 0.1),
        ge=0,
        le=1,
    )
    sentiment: float = Field(
        config_float("weights", "sentiment", 0.2),
        ge=0,
        le=1,
    )
    comment_quality: float = Field(
        config_float("weights", "comment_quality", 0.2),
        ge=0,
        le=1,
    )


class RecommendFilters(BaseModel):
    """推荐结果的筛选和排序条件。"""

    duration_min: int | None = Field(None, ge=0)
    duration_max: int | None = Field(None, ge=0)
    sort_by: Literal["score", "relevance", "view", "time"] = Field("score")


class RecommendRequest(BaseModel):
    """推荐接口请求体。"""

    query: str = Field(min_length=1, max_length=200)
    category_id: str | None = None
    limit: int = Field(10, ge=1, le=50)
    page: int = Field(1, ge=1)
    weights: Weights = Weights()
    filters: RecommendFilters = RecommendFilters()


def get_recommend_session():
    """提供一个 SQLModel Session，请求结束后自动关闭。"""
    session = database.get_session()
    try:
        yield session
    finally:
        session.close()


def serialize_value(value):
    """把 datetime 值转成统一字符串，其他值原样返回。"""
    if isinstance(value, datetime):
        return value.strftime("%Y-%m-%d %H:%M:%S")
    return value


def tokenize(text):
    """使用 jieba 分词并用空格连接，供 TF-IDF 使用。"""
    return " ".join(jieba.lcut((text or "").lower()))


_EMBEDDING_MODEL = None


def get_similarity_config():
    """读取语义相似度配置。"""
    return RECOMMEND_CONFIG.get("similarity", {})


def load_embedding_model(model_name):
    """加载 sentence-transformers 模型，失败时返回 None。"""
    global _EMBEDDING_MODEL
    if _EMBEDDING_MODEL is not None:
        return _EMBEDDING_MODEL

    try:
        from sentence_transformers import SentenceTransformer

        _EMBEDDING_MODEL = SentenceTransformer(model_name, device="cpu")
    except Exception as exc:
        print(f"向量模型加载失败，回退到 TF-IDF：{exc}")
        _EMBEDDING_MODEL = None
    return _EMBEDDING_MODEL


def load_video_embeddings(session):
    """读取 video_embeddings 表，返回 bvid -> 归一化向量。"""
    try:
        import numpy as np
    except ImportError:
        return {}

    rows = session.exec(select(VideoEmbedding)).all()
    embeddings = {}
    for row in rows:
        if not row.embedding:
            continue
        vector = np.frombuffer(row.embedding, dtype="float32")
        if row.dimension and len(vector) != int(row.dimension):
            continue
        embeddings[row.bvid] = vector
    return embeddings


def embedding_similarities(query, videos, model_name, session):
    """使用语义向量模型计算用户输入与每个视频的相关度。"""
    model = load_embedding_model(model_name)
    if model is None:
        return None

    embeddings = load_video_embeddings(session)
    if not embeddings:
        return None

    try:
        import numpy as np

        query_embedding = model.encode(
            [query],
            normalize_embeddings=True,
            convert_to_numpy=True,
        )
        if query_embedding.ndim == 2:
            query_embedding = query_embedding[0]
    except Exception as exc:
        print(f"查询向量生成失败，回退到 TF-IDF：{exc}")
        return None

    scores = []
    for video in videos:
        vector = embeddings.get(video["bvid"])
        if vector is None:
            scores.append(0.0)
            continue
        score = float(np.dot(query_embedding, vector))
        scores.append(max(0.0, min(score, 1.0)))
    return scores


def tfidf_similarities(query, videos):
    """使用 TF-IDF 计算查询与视频文本的余弦相似度。"""
    from sklearn.feature_extraction.text import TfidfVectorizer
    from sklearn.metrics.pairwise import cosine_similarity

    texts = [video["video_text"] or video["title"] for video in videos]
    if not texts:
        return []
    corpus = [tokenize(query)] + [tokenize(text) for text in texts]
    vectorizer = TfidfVectorizer()
    matrix = vectorizer.fit_transform(corpus)
    return cosine_similarity(matrix[0:1], matrix[1:]).flatten().tolist()


def compute_similarities(query, videos, session):
    """优先使用语义向量，失败或未配置时回退到 TF-IDF。"""
    similarity_config = get_similarity_config()
    method = similarity_config.get("method", "tfidf")
    if method == "embedding":
        model_name = similarity_config.get(
            "model_name", "BAAI/bge-small-zh-v1.5"
        )
        scores = embedding_similarities(query, videos, model_name, session)
        if scores is not None and len(scores) == len(videos):
            return scores
    return tfidf_similarities(query, videos)


def load_categories():
    """读取学习方向分类和置信度阈值配置。"""
    data = yaml.safe_load(CATEGORIES_FILE.read_text(encoding="utf-8"))
    return data["categories"], data.get("thresholds", {})


def classify_query(query, categories):
    """把用户输入和分类文本比较，返回按分数降序的分类列表。"""
    from sklearn.feature_extraction.text import TfidfVectorizer
    from sklearn.metrics.pairwise import cosine_similarity

    classification = RECOMMEND_CONFIG.get("classification", {})
    keyword_weight = float(classification.get("keyword_weight", 0.5))
    similarity_weight = float(classification.get("similarity_weight", 0.5))

    targets = []
    for category in categories:
        if category.get("id") == "other":
            continue
        text = " ".join(
            [category.get("name", ""), category.get("description", "")]
            + (category.get("keywords") or [])
        )
        targets.append((category, text))

    if not targets:
        return []

    corpus = [tokenize(query)] + [tokenize(text) for _, text in targets]
    vectorizer = TfidfVectorizer()
    matrix = vectorizer.fit_transform(corpus)
    similarities = cosine_similarity(matrix[0:1], matrix[1:]).flatten()

    scored = []
    for (category, _), similarity in zip(targets, similarities):
        keywords = category.get("keywords") or []
        hits = sum(1 for word in keywords if word.lower() in query.lower())
        keyword_score = min(hits / max(len(keywords), 1), 1.0)
        score = keyword_weight * keyword_score + similarity_weight * float(
            similarity
        )
        scored.append((category, score))

    scored.sort(key=lambda item: item[1], reverse=True)
    return scored


def classify_result(query, categories, thresholds):
    """根据分类分数差和阈值，判断高、中、低置信度。"""
    scored = classify_query(query, categories)
    if not scored:
        return {
            "id": "other",
            "name": "其他学习",
            "confidence": 0.0,
            "level": "low",
        }, []

    top_category, top_score = scored[0]
    second_score = scored[1][1] if len(scored) > 1 else 0.0
    diff = top_score - second_score
    high_diff = float(thresholds.get("high_confidence_diff", 0.25))
    low_score = float(thresholds.get("low_confidence_score", 0.30))

    if diff > high_diff:
        level = "high"
    elif top_score >= low_score:
        level = "medium"
    else:
        level = "low"

    result = {
        "id": top_category.get("id"),
        "name": top_category.get("name"),
        "confidence": round(top_score, 4),
        "level": level,
    }
    candidates = [
        {"id": cat.get("id"), "name": cat.get("name")}
        for cat, _ in scored[:3]
    ]
    return result, candidates


def get_optional_user_id(credentials, session):
    """尝试解析可选 Bearer Token，返回用户 ID；没有或无效时返回 None。"""
    if not credentials or not credentials.credentials:
        return None
    try:
        payload = security.decode_access_token(credentials.credentials)
    except Exception:
        return None
    username = payload.get("sub")
    if not username:
        return None
    user = session.exec(select(User).where(User.username == username)).first()
    return user.id if user else None


def load_videos(session):
    """从 SQLModel 模型加载推荐所需的视频数据。"""
    rows = session.exec(
        select(
            Video,
            UpInfo.up_name,
            VideoText.video_text,
            VideoScore.popularity,
            VideoScore.sentiment,
            VideoScore.comment_quality,
            VideoScore.tag_consistency,
            VideoScore.tag_consistency_level,
        )
        .join(UpInfo, UpInfo.mid == Video.mid, isouter=True)
        .join(VideoText, VideoText.bvid == Video.bvid, isouter=True)
        .join(VideoScore, VideoScore.bvid == Video.bvid, isouter=True)
    ).all()

    categories = session.exec(select(VideoCategory)).all()
    category_map = {}
    for category in categories:
        category_map.setdefault(category.bvid, []).append(category.category_id)

    videos = []
    for row in rows:
        video, up_name, video_text, popularity, sentiment, comment_quality, tag_consistency, tag_level = row
        videos.append(
            {
                "bvid": video.bvid,
                "title": video.title or "",
                "up_name": up_name or "",
                "cover_url": video.cover_url or "",
                "mid": video.mid,
                "view_count": video.view_count or 0,
                "like_count": video.like_count or 0,
                "favorite_count": video.favorite_count or 0,
                "video_text": video_text or "",
                "popularity": float(popularity or 0.0),
                "sentiment": float(sentiment or 0.0),
                "comment_quality": float(comment_quality or 0.0),
                "tag_consistency": (
                    float(tag_consistency) if tag_consistency is not None else None
                ),
                "tag_consistency_level": tag_level or "missing",
                "duration_seconds": video.duration_seconds or 0,
                "published_at": video.published_at,
                "categories": category_map.get(video.bvid, []),
            }
        )
    return videos


@router.get("/categories", summary="获取学习方向分类")
def get_categories():
    """返回所有学习方向分类。"""
    categories, _ = load_categories()
    return {
        "categories": [
            {
                "id": category.get("id"),
                "name": category.get("name"),
                "description": category.get("description", ""),
            }
            for category in categories
        ]
    }


@router.get("/videos", summary="获取分类视频列表")
def list_videos(
    category_id: str | None = Query(None),
    page: int = Query(1, ge=1),
    page_size: int = Query(20, ge=1, le=100),
    sort_by: str = Query("score"),
    session: Session = Depends(get_recommend_session),
):
    """按分类、分页和排序返回视频列表。"""
    videos = load_videos(session)
    if category_id:
        videos = [
            video for video in videos if category_id in video["categories"]
        ]

    for video in videos:
        video["score"] = (
            0.4 * video["popularity"]
            + 0.3 * video["sentiment"]
            + 0.3 * video["comment_quality"]
        )

    order_keys = {
        "score": lambda item: item["score"],
        "view": lambda item: item["view_count"],
        "time": lambda item: item["published_at"] or "",
    }
    videos.sort(key=order_keys.get(sort_by, order_keys["score"]), reverse=True)

    start = (page - 1) * page_size
    end = start + page_size
    items = videos[start:end]
    return {
        "total": len(videos),
        "page": page,
        "page_size": page_size,
        "videos": [
            {
                "bvid": item["bvid"],
                "title": item["title"],
                "up_name": item["up_name"],
                "cover_url": item["cover_url"],
                "view_count": item["view_count"],
                "score": round(item["score"], 4),
                "tag_consistency": item["tag_consistency"],
                "tag_consistency_level": item["tag_consistency_level"],
            }
            for item in items
        ],
    }


@router.get("/up/{mid}/videos", summary="获取 UP 主视频列表")
def list_up_videos(
    mid: int = ApiPath(description="UP 主 MID"),
    session: Session = Depends(get_recommend_session),
):
    """返回指定 UP 主的视频列表。"""
    up = session.get(UpInfo, mid)
    videos = [
        video for video in load_videos(session) if video["mid"] == mid
    ]
    videos.sort(key=lambda item: item["view_count"], reverse=True)
    return {
        "mid": mid,
        "up_name": up.up_name if up else "",
        "videos": [
            {
                "bvid": item["bvid"],
                "title": item["title"],
                "cover_url": item["cover_url"],
                "view_count": item["view_count"],
                "score": round(item["popularity"], 4),
            }
            for item in videos
        ],
    }


@router.post("/recommend", summary="推荐学习视频")
def recommend(
    payload: RecommendRequest,
    credentials: HTTPAuthorizationCredentials = Depends(optional_bearer_scheme),
    session: Session = Depends(get_recommend_session),
):
    """根据用户输入识别学习方向，返回按综合评分排序后的视频列表。"""
    categories, thresholds = load_categories()

    if payload.category_id:
        category = {"id": payload.category_id, "name": payload.category_id}
        candidates = [{"id": payload.category_id, "name": payload.category_id}]
    else:
        category, candidates = classify_result(
            payload.query, categories, thresholds
        )

    user_id = get_optional_user_id(credentials, session)
    if user_id:
        session.add(
            SearchHistory(
                user_id=user_id,
                keyword=payload.query,
                category_id=category.get("id", ""),
            )
        )
        session.commit()

    videos = load_videos(session)
    target_category = category.get("id")
    if target_category and target_category != "other":
        videos = [
            video for video in videos if target_category in video["categories"]
        ]

    filters = payload.filters
    if (
        filters.duration_min is not None
        and filters.duration_max is not None
        and filters.duration_min > filters.duration_max
    ):
        raise HTTPException(status_code=400, detail="duration_min 不能大于 duration_max")

    if filters.duration_min is not None:
        videos = [
            video for video in videos
            if video.get("duration_seconds", 0) >= filters.duration_min
        ]
    if filters.duration_max is not None:
        videos = [
            video for video in videos
            if video.get("duration_seconds", 0) <= filters.duration_max
        ]

    similarities = compute_similarities(payload.query, videos, session)
    tag_config = RECOMMEND_CONFIG.get("tag_consistency", {})
    scored_results = []
    for video, similarity in zip(videos, similarities):
        relevance_score = float(similarity)
        w = payload.weights
        score = (
            w.semantic_similarity * relevance_score
            + w.popularity * video["popularity"]
            + w.sentiment * video["sentiment"]
            + w.comment_quality * video["comment_quality"]
        )
        penalty = 1.0
        if video.get("tag_consistency_level") == "high_risk":
            penalty = float(tag_config.get("high_risk_penalty", 0.85))
        elif video.get("tag_consistency_level") == "low":
            penalty = float(tag_config.get("low_risk_penalty", 0.95))
        adjusted_score = score * penalty
        scored_results.append(
            {
                "adjusted_score": adjusted_score,
                "relevance_score": relevance_score,
                "view_count": video.get("view_count", 0),
                "published_at": video.get("published_at") or "",
                "bvid": video["bvid"],
                "title": video["title"],
                "up_name": video["up_name"],
                "cover_url": video["cover_url"],
                "raw_score": score,
                "popularity": video["popularity"],
                "sentiment": video["sentiment"],
                "comment_quality": video["comment_quality"],
                "tag_consistency": video["tag_consistency"],
                "tag_consistency_level": video["tag_consistency_level"],
                "penalty": penalty,
            }
        )

    sort_key = {
        "relevance": lambda item: item["relevance_score"],
        "view": lambda item: item["view_count"],
        "time": lambda item: item["published_at"],
    }.get(filters.sort_by, lambda item: item["adjusted_score"])
    scored_results.sort(key=sort_key, reverse=True)

    start = (payload.page - 1) * payload.limit
    end = start + payload.limit
    results = [
        {
            "bvid": item["bvid"],
            "title": item["title"],
            "up_name": item["up_name"],
            "cover_url": item["cover_url"],
            "relevance_score": round(item["relevance_score"], 4),
            "comprehensive_score": round(item["adjusted_score"], 4),
            "score": round(item["adjusted_score"], 4),
            "raw_score": round(item["raw_score"], 4),
            "detail": {
                "similarity": round(item["relevance_score"], 4),
                "popularity": round(item["popularity"], 4),
                "sentiment": round(item["sentiment"], 4),
                "comment_quality": round(item["comment_quality"], 4),
                "tag_consistency": item["tag_consistency"],
                "tag_consistency_level": item["tag_consistency_level"],
                "penalty": item["penalty"],
            },
        }
        for item in scored_results[start:end]
    ]

    return {
        "category": category,
        "candidates": candidates,
        "recommendations": results,
    }


@router.get("/videos/{bvid}", summary="获取视频详情")
def get_video(
    bvid: str = ApiPath(description="视频 BV 号"),
    session: Session = Depends(get_recommend_session),
):
    """返回单个视频的详情、UP 主信息和标签。"""
    video = session.get(Video, bvid)
    if not video:
        raise HTTPException(status_code=404, detail="视频不存在")

    up = session.get(UpInfo, video.mid)
    tags = session.exec(
        select(VideoTag.tag).where(VideoTag.bvid == bvid)
    ).all()
    data = video.model_dump()
    data = {column: serialize_value(value) for column, value in data.items()}
    data["up_name"] = up.up_name if up else ""
    data["tags"] = tags
    return data


@router.get("/videos/{bvid}/comments", summary="获取视频评论")
def get_video_comments(
    bvid: str = ApiPath(description="视频 BV 号"),
    cursor: int = Query(0, ge=0),
    limit: int = Query(20, ge=1, le=100),
    session: Session = Depends(get_recommend_session),
):
    """按游标分页返回视频评论。"""
    rows = session.exec(
        select(Comment)
        .where(Comment.bvid == bvid, Comment.rpid > cursor)
        .order_by(Comment.rpid)
        .limit(limit)
    ).all()
    comments = [
        {
            column: serialize_value(value)
            for column, value in row.__dict__.items()
            if not column.startswith("_")
        }
        for row in rows
    ]
    next_cursor = comments[-1]["rpid"] if len(comments) == limit else None
    return {"items": comments, "next_cursor": next_cursor}


@router.get("/videos/{bvid}/danmaku", summary="获取视频弹幕")
def get_video_danmaku(
    bvid: str = ApiPath(description="视频 BV 号"),
    cursor: int = Query(0, ge=0),
    limit: int = Query(50, ge=1, le=200),
    session: Session = Depends(get_recommend_session),
):
    """按游标分页返回视频弹幕。"""
    rows = session.exec(
        select(Danmaku)
        .where(Danmaku.bvid == bvid, Danmaku.id > cursor)
        .order_by(Danmaku.id)
        .limit(limit)
    ).all()
    danmaku = [
        {
            column: serialize_value(value)
            for column, value in row.__dict__.items()
            if not column.startswith("_")
        }
        for row in rows
    ]
    next_cursor = danmaku[-1]["id"] if len(danmaku) == limit else None
    return {"items": danmaku, "next_cursor": next_cursor}


@router.get("/videos/{bvid}/subtitles", summary="获取视频字幕")
def get_video_subtitles(
    bvid: str = ApiPath(description="视频 BV 号"),
    session: Session = Depends(get_recommend_session),
):
    """返回视频的全部分段字幕。"""
    rows = session.exec(
        select(Subtitle)
        .where(Subtitle.bvid == bvid)
        .order_by(Subtitle.cid, Subtitle.page, Subtitle.start_time)
    ).all()
    subtitles = [
        {
            column: serialize_value(value)
            for column, value in row.__dict__.items()
            if not column.startswith("_")
        }
        for row in rows
    ]
    return {"items": subtitles}


@router.get("/videos/{bvid}/analysis", summary="获取视频分析结果")
def get_video_analysis(
    bvid: str = ApiPath(description="视频 BV 号"),
    session: Session = Depends(get_recommend_session),
):
    """返回视频的评分、计数、关键词和分类提示。"""
    row = session.get(VideoScore, bvid)
    if not row:
        raise HTTPException(status_code=404, detail="视频分析数据不存在")

    keywords = [word for word in (row.keywords or "").split(",") if word]
    return {
        "bvid": bvid,
        "popularity": float(row.popularity or 0.0),
        "sentiment": float(row.sentiment or 0.0),
        "comment_quality": float(row.comment_quality or 0.0),
        "tag_consistency": (
            float(row.tag_consistency) if row.tag_consistency is not None else None
        ),
        "tag_consistency_level": row.tag_consistency_level or "missing",
        "danmaku_count": row.danmaku_count,
        "comment_count": row.comment_count,
        "subtitle_count": row.subtitle_count,
        "keywords": [{"word": word, "weight": 0.0} for word in keywords],
        "category_hint": row.category_hint,
    }
