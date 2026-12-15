"""Build the video_texts table used for semantic matching with SQLModel."""

from sqlmodel import select

from models import Video, VideoScore, VideoTag, VideoText
from session import get_session


def build_video_text_record(video, session):
    """为单个视频构建 video_texts 记录并写入当前事务。"""
    tags = session.exec(
        select(VideoTag.tag).where(VideoTag.bvid == video.bvid)
    ).all()
    score = session.get(VideoScore, video.bvid)
    keywords = score.keywords if score else ""
    parts = [
        video.title or "",
        video.description or "",
        " ".join(tags),
        keywords or "",
    ]
    video_text = " ".join(part for part in parts if part).strip()

    row = session.get(VideoText, video.bvid)
    if not row:
        row = VideoText()
        session.add(row)
    row.bvid = video.bvid
    row.video_text = video_text
    return row


def build_bvid(bvid, session):
    """按 BV 号构建单条视频文本，返回 VideoText 或 None。"""
    video = session.get(Video, bvid)
    if not video:
        return None
    return build_video_text_record(video, session)


def main():
    """兼容手动脚本入口：逐个视频生成 `video_texts`。"""
    session = get_session()
    try:
        videos = session.exec(select(Video)).all()
        for video in videos:
            build_video_text_record(video, session)
        session.commit()
    finally:
        session.close()

    print(f"video_texts 已生成 {len(videos)} 条")


if __name__ == "__main__":
    main()
