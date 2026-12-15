"""Import danmaku, comments and subtitles from crawler output with SQLModel."""

import csv
import json
from datetime import datetime

from sqlmodel import select

from models import Comment, Danmaku, Subtitle
from session import get_session


def to_int(value):
    """安全地把值转换成整数，失败时返回 0。"""
    try:
        return int(value)
    except (TypeError, ValueError):
        return 0


def parse_datetime(value):
    """把字符串解析成 `YYYY-MM-DD HH:MM:SS`，失败时返回 None。"""
    if not value:
        return None
    text = str(value).strip()
    if not text:
        return None
    try:
        parsed = datetime.fromisoformat(text)
    except ValueError:
        try:
            parsed = datetime.strptime(text, "%Y-%m-%d %H:%M:%S")
        except ValueError:
            return None
    return parsed.strftime("%Y-%m-%d %H:%M:%S")


def hms_to_seconds(value):
    """把 `HH:MM:SS` 文本转换成秒数。"""
    parts = str(value or "").split(":")
    if len(parts) != 3:
        return 0
    try:
        hours, minutes, seconds = map(int, parts)
    except ValueError:
        return 0
    return hours * 3600 + minutes * 60 + seconds


def extract_bvid(folder):
    """从视频目录名中提取 BV 号。"""
    name = folder.name
    if name.startswith("BV") and "_" in name:
        return name.split("_", 1)[0]
    return name


def import_danmaku(path, bvid, session):
    """导入单个弹幕 CSV 文件。"""
    with path.open("r", encoding="utf-8-sig", newline="") as handle:
        reader = csv.DictReader(handle)
        for row in reader:
            danmaku_id = to_int(row.get("弹幕id") or row.get("id"))
            if not danmaku_id:
                continue
            time_text = row.get("出现时间") or row.get("time_text") or ""
            item = session.get(Danmaku, danmaku_id)
            if not item:
                item = Danmaku()
                session.add(item)
            item.id = danmaku_id
            item.bvid = bvid
            item.time_text = time_text
            item.time_seconds = hms_to_seconds(time_text)
            item.weight = to_int(row.get("权重") or row.get("weight"))
            item.content = row.get("内容") or row.get("content") or ""
            item.hash = row.get("哈希") or row.get("hash") or ""
            item.send_time = parse_datetime(
                row.get("发送时间") or row.get("send_time")
            )
            item.pool = to_int(row.get("弹幕池") or row.get("pool"))


def import_comments(path, bvid, session):
    """导入单个评论 CSV 文件。"""
    with path.open("r", encoding="utf-8-sig", newline="") as handle:
        reader = csv.DictReader(handle)
        for row in reader:
            rpid = to_int(row.get("rpid"))
            if not rpid:
                continue
            ctime_text = row.get("ctime_text") or ""
            item = session.get(Comment, rpid)
            if not item:
                item = Comment()
                session.add(item)
            item.rpid = rpid
            item.bvid = bvid
            item.mid = to_int(row.get("mid"))
            item.user_name = row.get("user_name") or ""
            item.user_level = to_int(row.get("user_level"))
            item.sex = row.get("sex") or ""
            item.vip = to_int(row.get("vip"))
            item.message = row.get("message") or ""
            item.ctime_text = ctime_text
            item.ctime = parse_datetime(ctime_text)
            item.like_count = to_int(row.get("like") or row.get("like_count"))
            item.reply_count = to_int(row.get("reply_count"))
            item.state = to_int(row.get("state"))
            item.ip_location = row.get("ip_location") or ""
            item.image_urls = row.get("image_urls") or ""


def import_subtitle(path, bvid, session):
    """导入单个字幕 JSON 文件，并写入语言信息。"""
    with path.open("r", encoding="utf-8") as handle:
        data = json.load(handle)

    cid = to_int(data.get("cid"))
    page = to_int(data.get("page"))
    language = str(data.get("language") or "").strip()[:32]
    language_name = str(data.get("language_name") or "").strip()[:64]
    body = data.get("subtitle", {}).get("body", [])

    for item in body:
        start_time = float(item.get("from", 0) or 0)
        content = item.get("content") or ""
        if not content:
            continue
        existing = session.exec(
            select(Subtitle).where(
                Subtitle.bvid == bvid,
                Subtitle.cid == cid,
                Subtitle.page == page,
                Subtitle.language == language,
                Subtitle.start_time == start_time,
            )
        ).first()
        if not existing:
            existing = Subtitle()
            session.add(existing)
        existing.bvid = bvid
        existing.cid = cid
        existing.page = page
        existing.language = language
        existing.language_name = language_name
        existing.start_time = start_time
        existing.end_time = float(item.get("to", 0) or 0)
        existing.content = content


def import_video_folder(folder, session):
    """导入单个视频目录下的弹幕、评论和字幕文件。"""
    bvid = extract_bvid(folder)
    for path in folder.glob("danmaku_*.csv"):
        import_danmaku(path, bvid, session)
    for path in folder.glob("comments_*.csv"):
        import_comments(path, bvid, session)
    for path in folder.glob("subtitle_*.json"):
        import_subtitle(path, bvid, session)


def import_all(output_dir):
    """遍历输出目录，导入所有视频的弹幕、评论和字幕。"""
    session = get_session()
    try:
        video_root = output_dir / "video"
        if video_root.is_dir():
            for folder in video_root.iterdir():
                if folder.is_dir():
                    import_video_folder(folder, session)
        session.commit()
    finally:
        session.close()


def main():
    """从默认输出目录导入全部弹幕、评论和字幕。"""
    from config import OUTPUT_DIR
    import_all(OUTPUT_DIR)
    print("Danmaku, comments and subtitles import finished.")


if __name__ == "__main__":
    main()
