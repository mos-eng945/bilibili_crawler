"""在独立子进程中调用 bilibili 关键词搜索接口并返回结构化结果。"""

import argparse
import json
import math
import os
import sys
from pathlib import Path


ROOT_DIR = Path(__file__).resolve().parents[2]
BILIBILI_DIR = Path(
    os.environ.get("BILIBILI_CRAWLER_DIR") or ROOT_DIR / "bilibili"
)
RESULT_PREFIX = "CRAWLER_RESULT="


def emit_result(result):
    """输出机器可解析的结果行，普通日志保留在标准输出中。"""
    print(
        RESULT_PREFIX + json.dumps(result, ensure_ascii=False),
        flush=True,
    )


def to_int(value):
    """把搜索接口中的计数字段安全转换为整数。"""
    try:
        return int(value or 0)
    except (TypeError, ValueError):
        return 0


def build_parser():
    """创建关键词搜索子进程参数解析器。"""
    parser = argparse.ArgumentParser(description="B 站关键词搜索子进程")
    parser.add_argument("--keyword", required=True, help="搜索关键词")
    parser.add_argument("--page", type=int, default=1, help="搜索页码")
    parser.add_argument("--page-size", type=int, default=20, help="每页数量")
    parser.add_argument(
        "--all-pages",
        action="store_true",
        help="获取该关键词的全部搜索页",
    )
    return parser


def main():
    """执行搜索并输出标准化视频列表。"""
    args = build_parser().parse_args()
    keyword = args.keyword.strip()
    if not keyword:
        emit_result(
            {
                "ok": False,
                "error_code": "invalid_keyword",
                "error": "搜索关键词不能为空",
            }
        )
        return 2
    if args.page < 1 or not 1 <= args.page_size <= 50:
        emit_result(
            {
                "ok": False,
                "error_code": "invalid_page",
                "error": "页码必须大于 0，每页数量必须在 1 到 50 之间",
            }
        )
        return 2

    if str(BILIBILI_DIR) not in sys.path:
        sys.path.insert(0, str(BILIBILI_DIR))

    try:
        from bilibili_api import get_wbi_mixin_key, search_videos
        from crawler_common import clean_html_text
        from crawler_search import parse_search_video
        from login import (
            check_login_online,
            get_cookie_header,
            has_cookie,
            load_state,
        )
    except Exception as exc:
        emit_result(
            {
                "ok": False,
                "error_code": "crawler_import_failed",
                "error": f"无法加载 bilibili 搜索模块：{type(exc).__name__}: {exc}",
            }
        )
        return 1

    state = load_state()
    if not has_cookie(state) or not check_login_online(state):
        emit_result(
            {
                "ok": False,
                "error_code": "bilibili_login_invalid",
                "error": "Bilibili 登录状态无效，请先在 bilibili 目录更新登录状态",
            }
        )
        return 3

    items = []
    seen_bvids = set()
    total = 0
    num_pages = 0
    pages_fetched = 0
    current_page = 1 if args.all_pages else args.page
    max_pages = 20 if args.all_pages else args.page
    try:
        cookie = get_cookie_header(state)
        mixin_key = get_wbi_mixin_key(cookie)
        while current_page <= max_pages:
            data = search_videos(
                keyword,
                cookie,
                mixin_key,
                page=current_page,
                page_size=args.page_size,
            )
            pages_fetched += 1
            total = to_int(data.get("numResults")) or total
            num_pages = to_int(data.get("numPages")) or num_pages
            raw_items = data.get("result")
            if not isinstance(raw_items, list):
                raw_items = []
            for raw_item in raw_items:
                if not isinstance(raw_item, dict):
                    continue
                normalized = parse_search_video(raw_item)
                bvid = normalized.get("bvid") or ""
                if not bvid or bvid in seen_bvids:
                    continue
                seen_bvids.add(bvid)
                tags_text = normalized.get("tags") or ""
                tags = [
                    tag.strip()
                    for tag in str(tags_text).split(",")
                    if tag.strip()
                ]
                items.append(
                    {
                        "bvid": bvid,
                        "title": normalized.get("title") or "",
                        "description": clean_html_text(
                            raw_item.get("description") or ""
                        ),
                        "mid": to_int(normalized.get("mid")),
                        "up_name": normalized.get("author") or "",
                        "partition_name": normalized.get("partition") or "",
                        "tags": tags,
                        "duration_seconds": to_int(
                            normalized.get("duration_seconds")
                        ),
                        "cover_url": normalized.get("cover_url") or "",
                        "view_count": to_int(normalized.get("play_count")),
                        "like_count": to_int(normalized.get("like")),
                        "favorite_count": to_int(
                            normalized.get("favorite_count")
                        ),
                        "danmaku_count": to_int(
                            normalized.get("danmaku_count")
                        ),
                        "published_at": normalized.get("published_at") or "",
                    }
                )

            if not args.all_pages or not raw_items:
                break
            total_pages = max(
                num_pages,
                math.ceil(total / args.page_size) if total else 0,
            )
            if total_pages and current_page >= total_pages:
                break
            if not data.get("next") and total and current_page * args.page_size >= total:
                break
            current_page += 1
    except Exception as exc:
        emit_result(
            {
                "ok": False,
                "error_code": "search_failed",
                "error": f"B 站关键词搜索失败：{type(exc).__name__}: {exc}",
            }
        )
        return 1

    emit_result(
        {
            "ok": True,
            "keyword": keyword,
            "page": args.page,
            "page_size": args.page_size,
            "total": total,
            "num_pages": num_pages,
            "pages_fetched": pages_fetched,
            "has_more": (
                False
                if args.all_pages
                else args.page * args.page_size < total
            ),
            "items": items,
        }
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
