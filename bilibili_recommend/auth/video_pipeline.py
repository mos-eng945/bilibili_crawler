"""单视频按需采集、入库、分析和聚合查询服务。"""

import re
import sys
import threading
from contextlib import contextmanager
from datetime import datetime
from pathlib import Path

from sqlalchemy import func
from sqlmodel import select

from bilibili_crawler import (
    BilibiliCrawlCancelled,
    BilibiliCrawlError,
    crawl_video,
    raise_if_cancelled,
    reset_cancel_token,
    video_cancel_key,
)
from models import (
    Comment,
    Danmaku,
    Subtitle,
    UpInfo,
    Video,
    VideoScore,
    VideoTag,
    VideoText,
)


REPO_DIR = Path(__file__).resolve().parents[1]
DATABASE_DIR = REPO_DIR / "database"
ANALYSIS_DIR = REPO_DIR / "analysis"
# bilibili 的旧安装包也会提供顶层 session 模块；单视频处理必须优先使用本项目文件。
for module_dir in (REPO_DIR, DATABASE_DIR, ANALYSIS_DIR):
    value = str(module_dir)
    if value in sys.path:
        sys.path.remove(value)
for module_dir in (REPO_DIR, DATABASE_DIR, ANALYSIS_DIR):
    sys.path.insert(0, str(module_dir))

import build_video_categories as category_builder  # noqa: E402
import build_video_embeddings as embedding_builder  # noqa: E402
import build_video_texts as text_builder  # noqa: E402
import database_analysis  # noqa: E402
import import_video_files  # noqa: E402
import import_videos  # noqa: E402


BVID_PATTERN = re.compile(r"^BV[0-9A-Za-z]{10}$")
RAW_PARTS = ("info", "comments", "danmaku", "subtitles")
_VIDEO_LOCKS = {}
_LOCKS_GUARD = threading.Lock()


class InvalidBvidError(ValueError):
    """表示传入的 BV 号格式不合法。"""


class VideoPersistenceError(RuntimeError):
    """表示采集文件写入数据库时发生错误。"""


def validate_bvid(bvid):
    """校验并返回标准化后的 BV 号。"""
    value = (bvid or "").strip()
    if not BVID_PATTERN.fullmatch(value):
        raise InvalidBvidError("BV 号格式错误")
    return value


@contextmanager
def video_lock(bvid):
    """同一视频的采集和补齐操作串行执行，避免重复网络请求。"""
    with _LOCKS_GUARD:
        lock = _VIDEO_LOCKS.setdefault(bvid, threading.Lock())
    with lock:
        yield


def serialize_value(value):
    """把数据库时间字段转成接口使用的字符串格式。"""
    if isinstance(value, datetime):
        return value.strftime("%Y-%m-%d %H:%M:%S")
    return value


def get_video_detail_data(session, bvid):
    """读取视频基础信息、UP 主名称和标签。"""
    video = session.get(Video, bvid)
    if not video:
        return None
    up = session.get(UpInfo, video.mid)
    tags = session.exec(
        select(VideoTag.tag).where(VideoTag.bvid == bvid)
    ).all()
    data = {
        column: serialize_value(value)
        for column, value in video.model_dump().items()
    }
    data["up_name"] = up.up_name if up else ""
    data["tags"] = tags
    return data


def get_comments_data(session, bvid, cursor=0, limit=20):
    """读取评论，limit 为 None 时返回该视频全部评论。"""
    statement = (
        select(Comment)
        .where(Comment.bvid == bvid, Comment.rpid > cursor)
        .order_by(Comment.rpid)
    )
    if limit is not None:
        statement = statement.limit(limit)
    rows = session.exec(statement).all()
    items = [
        {
            column: serialize_value(value)
            for column, value in row.__dict__.items()
            if not column.startswith("_")
        }
        for row in rows
    ]
    next_cursor = None
    if limit is not None and len(items) == limit and items:
        next_cursor = items[-1]["rpid"]
    return {"items": items, "next_cursor": next_cursor}


def get_danmaku_data(session, bvid, cursor=0, limit=50):
    """读取弹幕，limit 为 None 时返回该视频全部弹幕。"""
    statement = (
        select(Danmaku)
        .where(Danmaku.bvid == bvid, Danmaku.id > cursor)
        .order_by(
            Danmaku.cid,
            Danmaku.time_text,
            Danmaku.weight.desc(),
            Danmaku.id,
        )
    )
    if limit is not None:
        statement = statement.limit(limit)
    rows = session.exec(statement).all()
    items = [
        {
            column: serialize_value(value)
            for column, value in row.__dict__.items()
            if not column.startswith("_")
        }
        for row in rows
    ]
    next_cursor = None
    if limit is not None and len(items) == limit and items:
        next_cursor = items[-1]["id"]
    return {"items": items, "next_cursor": next_cursor}


def get_subtitles_data(session, bvid):
    """读取指定视频的全部字幕分段。"""
    rows = session.exec(
        select(Subtitle)
        .where(Subtitle.bvid == bvid)
        .order_by(Subtitle.cid, Subtitle.page, Subtitle.start_time)
    ).all()
    items = [
        {
            column: serialize_value(value)
            for column, value in row.__dict__.items()
            if not column.startswith("_")
        }
        for row in rows
    ]
    return {"items": items}


def get_analysis_data(session, bvid):
    """读取 video_scores 中已经计算完成的分析结果。"""
    row = session.get(VideoScore, bvid)
    if not row:
        return None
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


def calculate_popularity(view_count, like_count, favorite_count, danmaku_count):
    """按现有热度公式计算单个视频的基础热度分。"""
    return database_analysis.normalize_popularity(
        max(0, int(view_count or 0)),
        max(0, int(like_count or 0)),
        max(0, int(favorite_count or 0)),
        max(0, int(danmaku_count or 0)),
    )


def persist_crawl_result(
    session,
    bvid,
    requested_parts,
    result,
    include_info,
    commit=True,
):
    """把采集子进程返回的文件写入数据库，成功或全部回滚。"""
    parts_data = result.get("parts") or {}
    persisted = []
    try:
        info_data = parts_data.get("info") or {}
        info_path = info_data.get("path")
        if info_path and ("info" in requested_parts or include_info):
            import_videos.import_video_info(Path(info_path), session)
            persisted.append("info")

        if "comments" in requested_parts and "comments" in parts_data:
            paths = (parts_data.get("comments") or {}).get("paths") or []
            if not paths:
                raise VideoPersistenceError("评论采集未生成 CSV 文件")
            import_video_files.import_comments(Path(paths[0]), bvid, session)
            persisted.append("comments")

        if "danmaku" in requested_parts and "danmaku" in parts_data:
            paths = (parts_data.get("danmaku") or {}).get("paths") or []
            for path in paths:
                import_video_files.import_danmaku(Path(path), bvid, session)
            persisted.append("danmaku")

        if "subtitles" in requested_parts and "subtitles" in parts_data:
            paths = (parts_data.get("subtitles") or {}).get("paths") or []
            for path in paths:
                import_video_files.import_subtitle(Path(path), bvid, session)
            persisted.append("subtitles")

        if commit:
            session.commit()
        else:
            session.flush()
    except Exception as exc:
        session.rollback()
        if isinstance(exc, VideoPersistenceError):
            raise
        raise VideoPersistenceError(
            f"视频 {bvid} 数据入库失败：{type(exc).__name__}: {exc}"
        ) from exc
    return persisted


def _raise_part_errors(errors):
    """把子进程收集到的单类采集错误转换成调用异常。"""
    if not errors:
        return
    details = "；".join(
        f"{item.get('part')}: {item.get('error')}" for item in errors
    )
    raise BilibiliCrawlError(
        f"部分视频数据采集失败：{details}",
        code="partial_crawl_failed",
        details={"errors": errors},
    )


def crawl_single_part(bvid, part, session):
    """采集并入库单个数据类别，已存在时按主键或唯一键更新。"""
    bvid = validate_bvid(bvid)
    if part not in RAW_PARTS:
        raise ValueError(f"不支持的采集类型：{part}")

    with video_lock(bvid):
        had_video = session.get(Video, bvid) is not None
        session.commit()
        reset_cancel_token(video_cancel_key(bvid))
        result = crawl_video(bvid, [part])
        include_info = part == "info" or not had_video
        persisted = persist_crawl_result(
            session,
            bvid,
            [part],
            result,
            include_info=include_info,
        )
        _raise_part_errors(result.get("errors") or [])
        if persisted and session.get(Video, bvid) is not None:
            compute_single_video_analysis(bvid, session)
            raise_if_cancelled(video_cancel_key(bvid))
        return persisted


def compute_single_video_analysis(bvid, session, commit=True):
    """为单个已入库视频计算分析、文本、分类并生成共享语义向量。"""
    bvid = validate_bvid(bvid)
    cancel_key = video_cancel_key(bvid)
    raise_if_cancelled(cancel_key)
    video = session.get(Video, bvid)
    if not video:
        raise VideoPersistenceError(f"视频 {bvid} 尚未入库，无法分析")

    try:
        database_analysis.analyze_bvid(bvid, session)
        session.flush()
        text_builder.build_bvid(bvid, session)
        session.flush()
        category_builder.build_bvid(bvid, session)
        session.flush()
        if commit:
            session.commit()
    except Exception as exc:
        if commit:
            session.rollback()
        raise VideoPersistenceError(
            f"视频 {bvid} 分析失败：{type(exc).__name__}: {exc}"
        ) from exc
    try:
        raise_if_cancelled(cancel_key)
        embedded = embedding_builder.build_bvid(bvid, session) is not None
        if embedded:
            if commit:
                session.commit()
            else:
                session.flush()
        elif commit:
            session.rollback()
    except BilibiliCrawlCancelled:
        raise
    except Exception as exc:
        if commit:
            session.rollback()
        print(f"视频 {bvid} 语义向量生成失败，保留 TF-IDF 回退：{exc}")
    return True


def get_video_content_counts(session, bvid):
    """统计数据库中该视频实际存在的评论、弹幕和字幕记录数。"""
    counts = {}
    for key, model in (
        ("comments", Comment),
        ("danmaku", Danmaku),
        ("subtitles", Subtitle),
    ):
        counts[key] = int(
            session.exec(
                select(func.count())
                .select_from(model)
                .where(model.bvid == bvid)
            ).one()
            or 0
        )
    return counts


def get_full_video(bvid, session):
    """返回视频完整数据；视频未入库或三类内容全空时重新采集。"""
    bvid = validate_bvid(bvid)
    crawled = []

    with video_lock(bvid):
        cancel_key = video_cancel_key(bvid)
        reset_cancel_token(cancel_key)
        has_video = session.get(Video, bvid) is not None
        content_counts = {
            "comments": 0,
            "danmaku": 0,
            "subtitles": 0,
        }
        if has_video:
            content_counts = get_video_content_counts(session, bvid)
        all_content_empty = (
            content_counts["comments"] == 0
            and content_counts["danmaku"] == 0
            and content_counts["subtitles"] == 0
        )
        session.commit()
        try:
            if not has_video or all_content_empty:
                result = crawl_video(bvid, list(RAW_PARTS))
                persisted = persist_crawl_result(
                    session,
                    bvid,
                    list(RAW_PARTS),
                    result,
                    include_info=True,
                    commit=False,
                )
                if result.get("errors"):
                    session.commit()
                    _raise_part_errors(result.get("errors") or [])
                raise_if_cancelled(cancel_key)
                compute_single_video_analysis(
                    bvid,
                    session,
                    commit=False,
                )
                raise_if_cancelled(cancel_key)
                session.commit()
                crawled.extend(persisted)
                crawled.append("analysis")
            elif session.get(VideoScore, bvid) is None:
                compute_single_video_analysis(
                    bvid,
                    session,
                    commit=False,
                )
                raise_if_cancelled(cancel_key)
                session.commit()
                crawled.append("analysis")
        except Exception:
            session.rollback()
            raise

    video = get_video_detail_data(session, bvid)
    comments = get_comments_data(session, bvid, cursor=0, limit=None)
    danmaku = get_danmaku_data(session, bvid, cursor=0, limit=None)
    subtitles = get_subtitles_data(session, bvid)
    analysis = get_analysis_data(session, bvid)
    return {
        "bvid": bvid,
        "crawled": crawled,
        "video": video,
        "comments": {
            "total": len(comments["items"]),
            "items": comments["items"],
        },
        "danmaku": {
            "total": len(danmaku["items"]),
            "items": danmaku["items"],
        },
        "subtitles": {
            "total": len(subtitles["items"]),
            "items": subtitles["items"],
        },
        "analysis": analysis,
    }
