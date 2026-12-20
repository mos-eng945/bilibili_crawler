"""SQLModel table models for the Bilibili recommendation database."""

from datetime import datetime

from sqlalchemy import BigInteger, BLOB, Column, DateTime, Integer, Text
from sqlmodel import Field, SQLModel


class User(SQLModel, table=True):
    __tablename__ = "users"

    id: int | None = Field(default=None, primary_key=True)
    username: str = Field(unique=True, max_length=20)
    password_hash: str = Field(max_length=255)
    avatar: str = Field(default="", max_length=512)
    created_at: datetime | None = Field(
        default=None,
        sa_column=Column(DateTime),
    )


class LoginAttempt(SQLModel, table=True):
    __tablename__ = "login_attempts"

    username: str = Field(primary_key=True, max_length=20)
    fail_count: int = Field(default=0)
    locked_until: datetime | None = Field(
        default=None,
        sa_column=Column(DateTime),
    )


class SearchHistory(SQLModel, table=True):
    __tablename__ = "search_history"

    id: int | None = Field(default=None, primary_key=True)
    user_id: int
    keyword: str = Field(default="", max_length=200)
    category_id: str = Field(default="", max_length=64)
    created_at: datetime | None = Field(
        default=None,
        sa_column=Column(DateTime),
    )


class Video(SQLModel, table=True):
    __tablename__ = "videos"

    bvid: str = Field(primary_key=True, max_length=32)
    title: str | None = Field(default=None, sa_column=Column(Text))
    description: str | None = Field(default=None, sa_column=Column(Text))
    mid: int = Field(default=0)
    published_at: datetime | None = Field(
        default=None,
        sa_column=Column(DateTime),
    )
    duration_seconds: int = Field(default=0)
    tid: int = Field(default=0)
    partition_name: str = Field(default="", max_length=64)
    cover_url: str = Field(default="", max_length=512)
    view_count: int = Field(default=0)
    like_count: int = Field(default=0)
    coin_count: int = Field(default=0)
    favorite_count: int = Field(default=0)
    share_count: int = Field(default=0)
    reply_count: int = Field(default=0)
    danmaku_count: int = Field(default=0)
    updated_at: datetime | None = Field(
        default=None,
        sa_column=Column(DateTime),
    )


class UpInfo(SQLModel, table=True):
    __tablename__ = "up_info"

    mid: int = Field(primary_key=True)
    up_name: str = Field(default="", max_length=255)
    face_url: str = Field(default="", max_length=512)
    follower_count: int = Field(default=0)
    updated_at: datetime | None = Field(
        default=None,
        sa_column=Column(DateTime),
    )


class VideoTag(SQLModel, table=True):
    __tablename__ = "video_tags"

    id: int | None = Field(default=None, primary_key=True)
    bvid: str = Field(max_length=32)
    tag: str = Field(max_length=255)


class Danmaku(SQLModel, table=True):
    __tablename__ = "danmaku"

    id: int = Field(primary_key=True)
    bvid: str = Field(max_length=32)
    cid: int = Field(
        default=0,
        sa_column=Column(BigInteger, default=0, index=True),
    )
    time_text: str = Field(default="", max_length=32)
    weight: int = Field(default=1)
    content: str | None = Field(default=None, sa_column=Column(Text))
    hash: str = Field(default="", max_length=64)
    send_time: datetime | None = Field(
        default=None,
        sa_column=Column(DateTime),
    )
    pool: int = Field(default=0)


class Comment(SQLModel, table=True):
    __tablename__ = "comments"

    rpid: int = Field(primary_key=True)
    bvid: str = Field(max_length=32)
    mid: int = Field(default=0)
    user_name: str = Field(default="", max_length=255)
    user_level: int = Field(default=0)
    sex: str = Field(default="", max_length=16)
    vip: int = Field(default=0)
    message: str | None = Field(default=None, sa_column=Column(Text))
    ctime_text: str = Field(default="", max_length=64)
    ctime: datetime | None = Field(
        default=None,
        sa_column=Column(DateTime),
    )
    like_count: int = Field(default=0)
    reply_count: int = Field(default=0)
    state: int = Field(default=0)
    ip_location: str = Field(default="", max_length=64)
    image_urls: str | None = Field(default=None, sa_column=Column(Text))


class Subtitle(SQLModel, table=True):
    __tablename__ = "subtitles"

    id: int | None = Field(default=None, primary_key=True)
    bvid: str = Field(max_length=32)
    cid: int = Field(default=0)
    page: int = Field(default=0)
    language: str = Field(default="", max_length=32)
    language_name: str = Field(default="", max_length=64)
    start_time: float = Field(default=0)
    end_time: float = Field(default=0)
    content: str | None = Field(default=None, sa_column=Column(Text))


class VideoCategory(SQLModel, table=True):
    __tablename__ = "video_categories"

    id: int | None = Field(default=None, primary_key=True)
    bvid: str = Field(max_length=32)
    category_id: str = Field(max_length=64)
    score: int = Field(default=0)


class VideoText(SQLModel, table=True):
    __tablename__ = "video_texts"

    bvid: str = Field(primary_key=True, max_length=32)
    video_text: str | None = Field(default=None, sa_column=Column(Text))
    updated_at: datetime | None = Field(
        default=None,
        sa_column=Column(DateTime),
    )


class VideoScore(SQLModel, table=True):
    __tablename__ = "video_scores"

    bvid: str = Field(primary_key=True, max_length=32)
    popularity: float | None = Field(default=None)
    sentiment: float | None = Field(default=None)
    comment_quality: float | None = Field(default=None)
    danmaku_count: int = Field(default=0)
    comment_count: int = Field(default=0)
    subtitle_count: int = Field(default=0)
    keywords: str | None = Field(default=None, sa_column=Column(Text))
    category_hint: str | None = Field(default=None, max_length=64)
    updated_at: datetime | None = Field(
        default=None,
        sa_column=Column(DateTime),
    )


class VideoEmbedding(SQLModel, table=True):
    __tablename__ = "video_embeddings"

    bvid: str = Field(primary_key=True, max_length=32)
    embedding: bytes = Field(sa_column=Column(BLOB))
    dimension: int = Field(default=0)
    updated_at: datetime | None = Field(
        default=None,
        sa_column=Column(DateTime),
    )


class RecommendSearchVideo(SQLModel, table=True):
    """保存当前关键词的 B 站搜索结果，供后端统一排序和分页。"""

    __tablename__ = "recommend_search_videos"

    id: int | None = Field(default=None, primary_key=True)
    query_keyword: str = Field(max_length=200, index=True)
    bilibili_order: int = Field(default=0)
    bvid: str = Field(max_length=32, index=True)
    title: str | None = Field(default=None, sa_column=Column(Text))
    description: str | None = Field(default=None, sa_column=Column(Text))
    mid: int = Field(default=0, sa_column=Column(BigInteger, default=0))
    up_name: str = Field(default="", max_length=255)
    partition_name: str = Field(default="", max_length=64)
    tags: str | None = Field(default=None, sa_column=Column(Text))
    duration_seconds: int = Field(default=0)
    cover_url: str = Field(default="", max_length=512)
    view_count: int = Field(
        default=0,
        sa_column=Column(BigInteger, default=0),
    )
    like_count: int = Field(
        default=0,
        sa_column=Column(BigInteger, default=0),
    )
    comment_count: int = Field(
        default=0,
        sa_column=Column(BigInteger, default=0),
    )
    favorite_count: int = Field(
        default=0,
        sa_column=Column(BigInteger, default=0),
    )
    danmaku_count: int = Field(
        default=0,
        sa_column=Column(BigInteger, default=0),
    )
    published_at: str = Field(default="", max_length=64)
    sentiment: float = Field(default=0.0)
    comment_quality: float = Field(default=0.0)
    comprehensive_score: float = Field(default=0.0)
    category_ids: str = Field(default="", max_length=512)
    created_at: datetime | None = Field(
        default=None,
        sa_column=Column(DateTime),
    )
