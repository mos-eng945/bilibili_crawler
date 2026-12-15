"""Build the video_texts table used for semantic matching with SQLModel."""

from sqlmodel import select

from models import Video, VideoScore, VideoTag, VideoText
from session import get_session


def main():
    """为所有视频重建 `video_texts` 表。"""
    session = get_session()
    try:
        videos = session.exec(select(Video)).all()
        for video in videos:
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
        session.commit()
    finally:
        session.close()

    print(f"video_texts 已生成 {len(videos)} 条")


if __name__ == "__main__":
    main()
