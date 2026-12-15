"""Assign videos to learning categories and store them with SQLModel."""

import yaml
from pathlib import Path
from sqlmodel import select

from models import Video, VideoCategory, VideoScore, VideoTag
from session import get_session


CATEGORIES_FILE = Path(__file__).resolve().parents[1] / "config" / "categories.yaml"


def load_categories():
    """读取并返回 `categories.yaml` 中的学习方向分类。"""
    data = yaml.safe_load(CATEGORIES_FILE.read_text(encoding="utf-8"))
    return data["categories"]


def lower_text(value):
    """把文本转小写，空值或 None 返回空字符串。"""
    return (value or "").lower()


def build_video_text(video, tags, keywords):
    """拼接视频标题、简介、分区、标签和字幕关键词，供分类匹配使用。"""
    parts = [
        video.title or "",
        video.description or "",
        video.partition_name or "",
        " ".join(tags),
        keywords or "",
    ]
    return " ".join(part for part in parts if part).lower()


def match_categories(text, partition_name, categories):
    """根据关键词命中和分区匹配给视频打分，返回前三个分类。"""
    matches = []
    for category in categories:
        category_id = category.get("id", "")
        if category_id == "other":
            continue
        keywords = category.get("keywords") or []
        partitions = category.get("bilibili_partitions") or []
        keyword_hits = sum(
            1 for word in keywords if lower_text(word) in text
        )
        partition_hit = (
            1 if partition_name and partition_name in partitions else 0
        )
        score = keyword_hits + (2 if partition_hit else 0)
        if score > 0:
            matches.append((category_id, score))
    matches.sort(key=lambda item: item[1], reverse=True)
    return matches[:3]


def assign_video_categories(video, categories, session):
    """为单个视频重建学习方向分类记录，不提交事务。"""
    tags = session.exec(
        select(VideoTag.tag).where(VideoTag.bvid == video.bvid)
    ).all()
    score = session.get(VideoScore, video.bvid)
    keywords = score.keywords if score else ""
    text = build_video_text(video, tags, keywords)
    matches = match_categories(text, video.partition_name, categories)
    is_fallback = not matches
    if is_fallback:
        matches = [("other", 0)]

    old_rows = session.exec(
        select(VideoCategory).where(VideoCategory.bvid == video.bvid)
    ).all()
    for old_row in old_rows:
        session.delete(old_row)
    session.flush()

    for category_id, score_value in matches:
        existing = session.exec(
            select(VideoCategory).where(
                VideoCategory.bvid == video.bvid,
                VideoCategory.category_id == category_id,
            )
        ).first()
        if not existing:
            existing = VideoCategory()
            session.add(existing)
        existing.bvid = video.bvid
        existing.category_id = category_id
        existing.score = score_value
    return is_fallback


def build_bvid(bvid, session, categories=None):
    """按 BV 号为单个视频分配学习方向，返回是否归入其他学习。"""
    if categories is None:
        categories = load_categories()
    video = session.get(Video, bvid)
    if not video:
        return None
    return assign_video_categories(video, categories, session)


def main():
    """兼容手动脚本入口：逐个视频重建 `video_categories`。"""
    categories = load_categories()
    session = get_session()
    try:
        videos = session.exec(select(Video)).all()
        assigned = 0
        fallback = 0
        for video in videos:
            if assign_video_categories(video, categories, session):
                fallback += 1
            assigned += 1
        session.commit()
    finally:
        session.close()

    print(f"视频总数：{len(videos)}")
    print(f"已分类视频：{assigned}")
    print(f"归入其他学习：{fallback}")


if __name__ == "__main__":
    main()
