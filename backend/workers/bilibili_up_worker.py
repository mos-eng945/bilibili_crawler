"""在独立子进程中调用 bilibili UP 主视频采集器并返回结构化结果。"""

import argparse
import json
import os
import sys
from pathlib import Path


ROOT_DIR = Path(__file__).resolve().parents[2]
BILIBILI_DIR = Path(
    os.environ.get("BILIBILI_CRAWLER_DIR") or ROOT_DIR / "crawler"
)
RESULT_PREFIX = "CRAWLER_RESULT="


def emit_result(result):
    """输出机器可解析的结果行，普通采集日志保留在标准输出中。"""
    print(
        RESULT_PREFIX + json.dumps(result, ensure_ascii=False),
        flush=True,
    )


def build_parser():
    """创建 UP 主视频采集子进程参数解析器。"""
    parser = argparse.ArgumentParser(description="B 站 UP 主视频采集子进程")
    parser.add_argument("--mid", required=True, type=int, help="UP 主 MID")
    parser.add_argument("--page-size", type=int, default=50, help="每页数量")
    parser.add_argument("--workers", type=int, default=3, help="分页并发数")
    return parser


def main():
    """校验登录态、采集 UP 主全部公开视频并返回标准化数据。"""
    args = build_parser().parse_args()
    if args.mid <= 0:
        emit_result(
            {
                "ok": False,
                "error_code": "invalid_mid",
                "error": "UP 主 MID 必须大于 0",
            }
        )
        return 2

    if str(BILIBILI_DIR) not in sys.path:
        sys.path.insert(0, str(BILIBILI_DIR))

    try:
        from bilibili_api import get_wbi_mixin_key
        from crawler_common import clean_html_text, normalize_url
        from crawler_up import (
            fetch_follower_count_safely,
            fetch_user_video_items,
            fetch_video_info_safely,
            parse_user_video,
        )
        from cookie_env import load_user_cookie_state
        from login import (
            check_login_online,
            get_cookie_header,
            has_cookie,
        )
    except Exception as exc:
        emit_result(
            {
                "ok": False,
                "error_code": "crawler_import_failed",
                "error": f"无法加载 bilibili UP 主采集模块：{type(exc).__name__}: {exc}",
            }
        )
        return 1

    state = load_user_cookie_state()
    if not has_cookie(state) or not check_login_online(state):
        emit_result(
            {
                "ok": False,
                "error_code": "bilibili_login_invalid",
                "error": "当前账号的 Bilibili Cookie 无效或已过期，请在 Cookie 管理中重新扫码获取",
            }
        )
        return 3

    try:
        cookie = get_cookie_header(state)
        mixin_key = get_wbi_mixin_key(cookie)
        items, total = fetch_user_video_items(
            args.mid,
            cookie,
            mixin_key,
            page_size=max(1, min(args.page_size, 50)),
            workers=max(1, min(args.workers, 5)),
        )
        if not items:
            emit_result(
                {
                    "ok": False,
                    "error_code": "up_empty",
                    "error": f"UP 主 {args.mid} 没有公开视频，或该 MID 不存在",
                }
            )
            return 1

        follower_count = fetch_follower_count_safely(
            args.mid,
            "",
            cookie,
        )
        first_bvid = str(items[0].get("bvid") or "").strip()
        first_info = (
            fetch_video_info_safely(first_bvid, cookie)
            if first_bvid
            else None
        )
        owner = (first_info or {}).get("owner") or {}
        first_item = items[0]
        up_name = clean_html_text(
            owner.get("name")
            or first_item.get("author")
            or ""
        )
        face_url = normalize_url(
            owner.get("face")
            or first_item.get("upic")
            or first_item.get("face")
            or ""
        )

        rows = []
        for index, item in enumerate(items):
            video_info = first_info if index == 0 and first_info else None
            row = parse_user_video(
                item,
                video_info=video_info,
                author_follower_count=follower_count,
            )
            row["description"] = clean_html_text(
                item.get("description") or ""
            )
            row["up_face"] = face_url
            row["mid"] = args.mid
            if not row.get("author") and up_name:
                row["author"] = up_name
            rows.append(row)
    except Exception as exc:
        emit_result(
            {
                "ok": False,
                "error_code": "up_crawl_failed",
                "error": f"B 站 UP 主视频采集失败：{type(exc).__name__}: {exc}",
            }
        )
        return 1

    emit_result(
        {
            "ok": True,
            "mid": args.mid,
            "up_name": up_name,
            "face_url": face_url,
            "follower_count": int(follower_count or 0),
            "total": int(total or len(rows)),
            "videos": rows,
        }
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
