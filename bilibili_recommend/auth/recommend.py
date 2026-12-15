"""Recommendation, category and video endpoints backed by SQLModel."""

from datetime import datetime
from pathlib import Path
import threading
from typing import Literal

import jieba
import yaml
from fastapi import APIRouter, Depends, HTTPException, Path as ApiPath, Query
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from pydantic import BaseModel, Field
from sqlalchemy import asc, delete as sql_delete, desc, func
from sqlmodel import Session, select

import database
import security
import video_pipeline
from bilibili_crawler import (
    BilibiliCrawlCancelled,
    BilibiliCrawlError,
    BilibiliLoginError,
    cancel_video_crawl,
    fetch_all_bilibili_search_videos,
    fetch_up_videos,
)
from models import (
    Comment,
    Danmaku,
    RecommendSearchVideo,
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
from model_runtime import load_sentence_model


router = APIRouter(prefix="/api", tags=["recommend"])
optional_bearer_scheme = HTTPBearer(auto_error=False)

CATEGORIES_FILE = Path(__file__).resolve().parents[1] / "config" / "categories.yaml"
RECOMMEND_CONFIG_FILE = (
    Path(__file__).resolve().parents[1] / "config" / "recommend.yaml"
)


def load_recommend_config():
    """读取推荐阶段的分类、评论质量和相似度配置。"""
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
    limit: int = Field(20, ge=1, le=50)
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


def get_similarity_config():
    """读取语义相似度配置。"""
    return RECOMMEND_CONFIG.get("similarity", {})


def load_embedding_model(model_name):
    """加载 sentence-transformers 模型，失败时返回 None。"""
    return load_sentence_model(model_name)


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
    if not embeddings or any(
        video["bvid"] not in embeddings for video in videos
    ):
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


def load_videos(session, bvid=None):
    """从 SQLModel 模型加载推荐所需的视频数据。"""
    statement = (
        select(
            Video,
            UpInfo.up_name,
            VideoText.video_text,
            VideoScore.popularity,
            VideoScore.sentiment,
            VideoScore.comment_quality,
        )
        .join(UpInfo, UpInfo.mid == Video.mid, isouter=True)
        .join(VideoText, VideoText.bvid == Video.bvid, isouter=True)
        .join(VideoScore, VideoScore.bvid == Video.bvid, isouter=True)
    )
    if bvid:
        statement = statement.where(Video.bvid == bvid)
    rows = session.exec(statement).all()

    categories = session.exec(select(VideoCategory)).all()
    category_map = {}
    for category in categories:
        category_map.setdefault(category.bvid, []).append(category.category_id)

    videos = []
    for row in rows:
        video, up_name, video_text, popularity, sentiment, comment_quality = row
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
                "duration_seconds": video.duration_seconds or 0,
                "published_at": video.published_at,
                "categories": category_map.get(video.bvid, []),
            }
        )
    return videos


def get_video_analysis_summary(session, bvid, query=None):
    """返回单个视频的查询匹配度分和综合分。"""
    videos = load_videos(session, bvid=bvid)
    if not videos:
        return {
            "relevance_score": 0.0,
            "comprehensive_score": 0.0,
        }
    video = videos[0]
    comprehensive_score = (
        0.4 * video["popularity"]
        + 0.3 * video["sentiment"]
        + 0.3 * video["comment_quality"]
    )
    relevance_score = 0.0
    if query:
        similarities = compute_similarities(query, [video], session)
        if similarities:
            relevance_score = float(similarities[0])
    return {
        "relevance_score": round(relevance_score, 4),
        "comprehensive_score": round(comprehensive_score, 4),
    }


def to_plain_int(value):
    """把外部搜索计数安全转换为整数。"""
    try:
        return int(value or 0)
    except (TypeError, ValueError):
        return 0


def search_item_matches_category(item, category_id, categories):
    """按分类关键词和 B 站分区判断在线搜索结果是否属于指定方向。"""
    if not category_id or category_id == "other":
        return True
    target = None
    for category in categories:
        if category.get("id") == category_id:
            target = category
            break
    if not target:
        return True

    text = " ".join(
        [
            item.get("title") or "",
            item.get("description") or "",
            item.get("partition_name") or "",
            " ".join(item.get("tags") or []),
        ]
    ).lower()
    for keyword in target.get("keywords") or []:
        if str(keyword).lower() in text:
            return True
    partition = item.get("partition_name") or ""
    return bool(partition and partition in (target.get("bilibili_partitions") or []))


_SEARCH_TABLE_LOCK = threading.Lock()


def score_search_items(session, items, categories):
    """为全部 B 站搜索结果计算热度、综合分和分类标识。"""
    bvids = [
        item.get("bvid")
        for item in items
        if item.get("bvid")
    ]
    score_rows = []
    if bvids:
        score_rows = session.exec(
            select(VideoScore).where(VideoScore.bvid.in_(bvids))
        ).all()
    score_map = {row.bvid: row for row in score_rows}

    scored_rows = []
    for index, item in enumerate(items):
        bvid = item.get("bvid") or ""
        if not bvid:
            continue
        duration_seconds = to_plain_int(item.get("duration_seconds"))
        view_count = to_plain_int(item.get("view_count"))
        like_count = to_plain_int(item.get("like_count"))
        favorite_count = to_plain_int(item.get("favorite_count"))
        danmaku_count = to_plain_int(item.get("danmaku_count"))
        popularity = video_pipeline.calculate_popularity(
            view_count,
            like_count,
            favorite_count,
            danmaku_count,
        )
        score_row = score_map.get(bvid)
        sentiment = float(getattr(score_row, "sentiment", 0.0) or 0.0)
        comment_quality = float(
            getattr(score_row, "comment_quality", 0.0) or 0.0
        )
        comprehensive_score = (
            0.4 * popularity
            + 0.3 * sentiment
            + 0.3 * comment_quality
        )
        category_ids = []
        for category in categories:
            category_id = category.get("id") or ""
            if not category_id or category_id == "other":
                continue
            if search_item_matches_category(item, category_id, categories):
                category_ids.append(category_id)
        if not category_ids:
            category_ids.append("other")

        scored_rows.append(
            {
                "bilibili_order": index,
                "bvid": bvid,
                "title": item.get("title") or "",
                "description": item.get("description") or "",
                "mid": to_plain_int(item.get("mid")),
                "up_name": item.get("up_name") or "",
                "partition_name": item.get("partition_name") or "",
                "tags": ",".join(item.get("tags") or []),
                "duration_seconds": duration_seconds,
                "cover_url": item.get("cover_url") or "",
                "view_count": view_count,
                "like_count": like_count,
                "favorite_count": favorite_count,
                "danmaku_count": danmaku_count,
                "published_at": item.get("published_at") or "",
                "popularity": round(popularity, 6),
                "sentiment": round(sentiment, 6),
                "comment_quality": round(comment_quality, 6),
                "comprehensive_score": comprehensive_score,
                "category_ids": "," + ",".join(category_ids) + ",",
            }
        )
    return scored_rows


def replace_search_table_if_needed(session, keyword, categories):
    """关键词变化时抓取全部结果，并在成功后替换表中的上一轮数据。"""
    with _SEARCH_TABLE_LOCK:
        active_keyword = session.exec(
            select(RecommendSearchVideo.query_keyword).limit(1)
        ).first()
        if active_keyword == keyword:
            return False
        session.commit()

        result = fetch_all_bilibili_search_videos(keyword)
        scored_rows = score_search_items(
            session,
            result.get("items") or [],
            categories,
        )
        created_at = datetime.now()
        try:
            session.execute(sql_delete(RecommendSearchVideo))
            for row in scored_rows:
                row["query_keyword"] = keyword
                row["created_at"] = created_at
                session.add(RecommendSearchVideo(**row))
            session.commit()
        except Exception as exc:
            session.rollback()
            raise HTTPException(
                status_code=500,
                detail=f"搜索结果写入数据库失败：{exc}",
            ) from exc
        return True


def query_search_table(session, payload, keyword):
    """在数据库中对当前关键词的全部结果进行筛选、排序和分页。"""
    conditions = [RecommendSearchVideo.query_keyword == keyword]
    if payload.category_id and payload.category_id != "other":
        conditions.append(
            RecommendSearchVideo.category_ids.like(f"%,{payload.category_id},%")
        )
    filters = payload.filters
    if filters.duration_min is not None:
        conditions.append(
            RecommendSearchVideo.duration_seconds >= filters.duration_min
        )
    if filters.duration_max is not None:
        conditions.append(
            RecommendSearchVideo.duration_seconds <= filters.duration_max
        )

    total = int(
        session.exec(
            select(func.count())
            .select_from(RecommendSearchVideo)
            .where(*conditions)
        ).one()
        or 0
    )

    sort_by = filters.sort_by
    if sort_by == "view":
        order_by = [
            desc(RecommendSearchVideo.view_count),
            asc(RecommendSearchVideo.bilibili_order),
        ]
    elif sort_by == "time":
        order_by = [
            desc(RecommendSearchVideo.published_at),
            asc(RecommendSearchVideo.bilibili_order),
        ]
    elif sort_by == "score":
        order_by = [
            desc(RecommendSearchVideo.comprehensive_score),
            asc(RecommendSearchVideo.bilibili_order),
        ]
    else:
        order_by = [asc(RecommendSearchVideo.bilibili_order)]

    start = (payload.page - 1) * payload.limit
    rows = session.exec(
        select(RecommendSearchVideo)
        .where(*conditions)
        .order_by(*order_by)
        .offset(start)
        .limit(payload.limit)
    ).all()

    recommendations = [
        {
            "bvid": row.bvid,
            "title": row.title or "",
            "up_name": row.up_name or "",
            "cover_url": row.cover_url or "",
            "view_count": row.view_count,
            "published_at": row.published_at,
            "comprehensive_score": round(row.comprehensive_score, 4),
            "score": round(row.comprehensive_score, 4),
            "detail": {
                "popularity": round(row.popularity, 4),
                "sentiment": round(row.sentiment, 4),
                "comment_quality": round(row.comment_quality, 4),
            },
        }
        for row in rows
    ]
    return {
        "total": total,
        "num_pages": (total + payload.limit - 1) // payload.limit,
        "page": payload.page,
        "page_size": payload.limit,
        "has_more": payload.page * payload.limit < total,
        "recommendations": recommendations,
    }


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
            }
            for item in items
        ],
    }


@router.get("/up/{mid}/videos", summary="获取 UP 主视频列表")
def list_up_videos(
    mid: int = ApiPath(description="UP 主 MID"),
    session: Session = Depends(get_recommend_session),
):
    """实时调用 UP 主采集器，写入数据库并返回本次采集结果。"""
    try:
        up_result = fetch_up_videos(mid)
    except BilibiliLoginError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except BilibiliCrawlError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc

    rows = up_result.get("videos") or []
    up_name = up_result.get("up_name") or ""
    face_url = up_result.get("face_url") or ""
    follower_count = int(up_result.get("follower_count") or 0)
    if not up_name and rows:
        up_name = rows[0].get("author") or ""
    if not face_url:
        existing_up = session.get(UpInfo, mid)
        if existing_up:
            face_url = existing_up.face_url or ""

    try:
        up_row = session.get(UpInfo, mid)
        if not up_row:
            up_row = UpInfo(mid=mid)
            session.add(up_row)
        up_row.up_name = up_name
        up_row.face_url = face_url
        up_row.follower_count = follower_count

        import_videos = video_pipeline.import_videos
        for row in rows:
            normalized = import_videos.normalize_list_row(row)
            if not normalized:
                continue
            video, up, tags = normalized
            import_videos.upsert_video(session, video)
            import_videos.upsert_up(session, up)
            import_videos.upsert_tags(session, video["bvid"], tags)
        session.commit()
    except Exception as exc:
        session.rollback()
        raise HTTPException(
            status_code=500,
            detail=f"UP 主视频写入数据库失败：{exc}",
        ) from exc

    videos = []
    for row in rows:
        view_count = int(row.get("play_count") or 0)
        popularity = video_pipeline.calculate_popularity(
            view_count,
            int(row.get("like") or 0),
            int(row.get("favorite_count") or 0),
            int(row.get("danmaku_count") or 0),
        )
        videos.append(
            {
                "bvid": row.get("bvid") or "",
                "title": row.get("title") or "",
                "cover_url": row.get("cover_url") or "",
                "view_count": view_count,
                "score": round(popularity, 4),
            }
        )
    videos.sort(key=lambda item: item["view_count"], reverse=True)

    return {
        "mid": mid,
        "up_name": up_name,
        "face_url": face_url,
        "follower_count": follower_count,
        "total": int(up_result.get("total") or len(videos)),
        "videos": videos,
    }


@router.post("/recommend", summary="推荐学习视频")
def recommend(
    payload: RecommendRequest,
    credentials: HTTPAuthorizationCredentials = Depends(optional_bearer_scheme),
    session: Session = Depends(get_recommend_session),
):
    """调用 B 站关键词搜索，返回分页视频并计算视频综合分。"""
    categories, thresholds = load_categories()
    filters = payload.filters
    if (
        filters.duration_min is not None
        and filters.duration_max is not None
        and filters.duration_min > filters.duration_max
    ):
        raise HTTPException(status_code=400, detail="duration_min 不能大于 duration_max")

    if payload.category_id:
        category_name = payload.category_id
        for item in categories:
            if item.get("id") == payload.category_id:
                category_name = item.get("name") or payload.category_id
                break
        category = {"id": payload.category_id, "name": category_name}
        candidates = [{"id": payload.category_id, "name": category_name}]
    else:
        category, candidates = classify_result(
            payload.query, categories, thresholds
        )

    keyword = payload.query.strip()
    if not keyword:
        raise HTTPException(status_code=400, detail="搜索关键词不能为空")
    try:
        replace_search_table_if_needed(session, keyword, categories)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except BilibiliLoginError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except BilibiliCrawlError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc

    page_result = query_search_table(session, payload, keyword)

    user_id = get_optional_user_id(credentials, session)
    if user_id:
        session.add(
            SearchHistory(
                user_id=user_id,
                keyword=keyword,
                category_id=category.get("id", ""),
            )
        )
        session.commit()

    return {
        "category": category,
        "candidates": candidates,
        **page_result,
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
    cid: int | None = Query(None, ge=0, description="按分 P CID 筛选"),
    sort_by: Literal["time", "weight"] = Query(
        "time",
        description="time 按时间升序，weight 按权重降序",
    ),
    session: Session = Depends(get_recommend_session),
):
    """分页返回弹幕，按 CID 区分，默认时间升序并支持权重降序。"""
    cid_values = session.exec(
        select(Danmaku.cid)
        .where(Danmaku.bvid == bvid)
        .distinct()
        .order_by(Danmaku.cid)
    ).all()
    cids = [int(value or 0) for value in cid_values]

    conditions = [Danmaku.bvid == bvid]
    if cid is not None:
        conditions.append(Danmaku.cid == cid)
    if sort_by == "weight":
        order_by = [
            asc(Danmaku.cid),
            desc(Danmaku.weight),
            asc(Danmaku.time_text),
            asc(Danmaku.id),
        ]
    else:
        order_by = [
            asc(Danmaku.cid),
            asc(Danmaku.time_text),
            desc(Danmaku.weight),
            asc(Danmaku.id),
        ]

    rows = session.exec(
        select(Danmaku)
        .where(*conditions)
        .order_by(*order_by)
        .offset(cursor)
        .limit(limit + 1)
    ).all()
    has_more = len(rows) > limit
    rows = rows[:limit]
    danmaku = [
        {
            column: serialize_value(value)
            for column, value in row.__dict__.items()
            if not column.startswith("_")
        }
        for row in rows
    ]
    next_cursor = cursor + limit if has_more else None
    return {
        "items": danmaku,
        "next_cursor": next_cursor,
        "cids": cids,
    }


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
    """返回视频的评分、计数和分类提示。"""
    row = session.get(VideoScore, bvid)
    if not row:
        raise HTTPException(status_code=404, detail="视频分析数据不存在")

    return {
        "bvid": bvid,
        "popularity": float(row.popularity or 0.0),
        "sentiment": float(row.sentiment or 0.0),
        "comment_quality": float(row.comment_quality or 0.0),
        "danmaku_count": row.danmaku_count,
        "comment_count": row.comment_count,
        "subtitle_count": row.subtitle_count,
        "category_hint": row.category_hint,
    }


def run_video_pipeline_action(action):
    """统一把单视频采集和分析异常转换成 HTTP 响应。"""
    try:
        return action()
    except video_pipeline.InvalidBvidError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except BilibiliCrawlCancelled as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except BilibiliLoginError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except BilibiliCrawlError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc
    except video_pipeline.VideoPersistenceError as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@router.post("/videos/{bvid}/crawl/info", summary="采集单个视频信息并入库")
def crawl_video_info(
    bvid: str = ApiPath(description="视频 BV 号"),
    session: Session = Depends(get_recommend_session),
):
    """调用 bilibili 采集器获取视频信息，写入数据库后返回。"""

    def action():
        normalized = video_pipeline.validate_bvid(bvid)
        persisted = video_pipeline.crawl_single_part(
            normalized,
            "info",
            session,
        )
        return {
            "message": "视频信息采集完成",
            "bvid": normalized,
            "persisted": persisted,
            "video": video_pipeline.get_video_detail_data(session, normalized),
        }

    return run_video_pipeline_action(action)


@router.post("/videos/{bvid}/crawl/comments", summary="采集单个视频评论并入库")
def crawl_video_comments(
    bvid: str = ApiPath(description="视频 BV 号"),
    session: Session = Depends(get_recommend_session),
):
    """调用 bilibili 采集器采集一级评论并写入数据库。"""

    def action():
        normalized = video_pipeline.validate_bvid(bvid)
        persisted = video_pipeline.crawl_single_part(
            normalized,
            "comments",
            session,
        )
        data = video_pipeline.get_comments_data(
            session,
            normalized,
            cursor=0,
            limit=None,
        )
        return {
            "message": "视频评论采集完成",
            "bvid": normalized,
            "persisted": persisted,
            "total": len(data["items"]),
            "items": data["items"],
        }

    return run_video_pipeline_action(action)


@router.post("/videos/{bvid}/crawl/danmaku", summary="采集单个视频弹幕并入库")
def crawl_video_danmaku(
    bvid: str = ApiPath(description="视频 BV 号"),
    session: Session = Depends(get_recommend_session),
):
    """调用 bilibili 采集器采集全部分 P 弹幕并写入数据库。"""

    def action():
        normalized = video_pipeline.validate_bvid(bvid)
        persisted = video_pipeline.crawl_single_part(
            normalized,
            "danmaku",
            session,
        )
        data = video_pipeline.get_danmaku_data(
            session,
            normalized,
            cursor=0,
            limit=None,
        )
        return {
            "message": "视频弹幕采集完成",
            "bvid": normalized,
            "persisted": persisted,
            "total": len(data["items"]),
            "items": data["items"],
        }

    return run_video_pipeline_action(action)


@router.post("/videos/{bvid}/crawl/subtitles", summary="采集单个视频字幕并入库")
def crawl_video_subtitles(
    bvid: str = ApiPath(description="视频 BV 号"),
    session: Session = Depends(get_recommend_session),
):
    """调用 bilibili 采集器下载全部分 P 字幕并写入数据库。"""

    def action():
        normalized = video_pipeline.validate_bvid(bvid)
        persisted = video_pipeline.crawl_single_part(
            normalized,
            "subtitles",
            session,
        )
        data = video_pipeline.get_subtitles_data(session, normalized)
        return {
            "message": "视频字幕采集完成",
            "bvid": normalized,
            "persisted": persisted,
            "total": len(data["items"]),
            "items": data["items"],
        }

    return run_video_pipeline_action(action)


@router.get("/videos/{bvid}/full", summary="获取单个视频完整数据并按需采集分析")
def get_full_video(
    bvid: str = ApiPath(description="视频 BV 号"),
    query: str | None = Query(
        None,
        min_length=1,
        max_length=200,
        description="可选查询词，用于计算该视频的匹配度分",
    ),
    session: Session = Depends(get_recommend_session),
):
    """返回详情、评论、弹幕、字幕以及完整分析指标和综合分值。"""

    def action():
        result = video_pipeline.get_full_video(bvid, session)
        normalized = result["bvid"]
        analysis = result.get("analysis")
        if not analysis:
            analysis = {
                "bvid": normalized,
                "popularity": 0.0,
                "sentiment": 0.0,
                "comment_quality": 0.0,
                "danmaku_count": 0,
                "comment_count": 0,
                "subtitle_count": 0,
                "category_hint": None,
            }
        analysis.update(get_video_analysis_summary(
            session,
            normalized,
            query=query,
        ))
        result["analysis"] = analysis
        return result

    return run_video_pipeline_action(action)


@router.post("/videos/{bvid}/analysis/stop", summary="停止单个视频分析任务")
def stop_video_analysis(bvid: str = ApiPath(description="视频 BV 号")):
    """终止指定视频正在运行的采集子进程，阻止本次分析继续执行。"""

    def action():
        normalized = video_pipeline.validate_bvid(bvid)
        stopped = cancel_video_crawl(normalized)
        return {
            "message": "已发送停止指令" if stopped else "当前没有正在运行的分析任务",
            "bvid": normalized,
            "stopped": stopped,
        }

    return run_video_pipeline_action(action)
