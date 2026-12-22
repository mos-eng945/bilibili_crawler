"""在独立子进程中调用 bilibili 关键词搜索接口并返回结构化结果。"""

import argparse
from concurrent.futures import ThreadPoolExecutor, as_completed
import json
import math
import os
import random
import sys
import threading
import time
from pathlib import Path


ROOT_DIR = Path(__file__).resolve().parents[2]
BILIBILI_DIR = Path(
    os.environ.get("BILIBILI_CRAWLER_DIR") or ROOT_DIR / "crawler"
)
RESULT_PREFIX = "CRAWLER_RESULT="
DEFAULT_SEARCH_WORKERS = 2
MAX_SEARCH_WORKERS = 3
DEFAULT_MAX_PAGES = 10
MAX_SEARCH_PAGES = 20
SEARCH_PAGE_ATTEMPTS = 3
RATE_LIMIT_BASE_DELAY_SECONDS = 1.5
RATE_LIMIT_MAX_DELAY_SECONDS = 5.0

SEARCH_NON_RETRYABLE_MARKERS = (
    "code=-404 ",
    "code=-403 ",
    "code=62002 ",
    "code=62004 ",
    "code=12002 ",
    "HTTP 404",
)
SEARCH_RATE_LIMIT_MARKERS = (
    "HTTP 412",
    "HTTP 429",
    "code=-412 ",
    "code=-509 ",
    "code=-799 ",
    "v_voucher",
)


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


def is_non_retryable_error(exc):
    """判断错误是否属于资源不存在或无权限等确定性错误。"""
    message = str(exc)
    return any(marker in message for marker in SEARCH_NON_RETRYABLE_MARKERS)


def is_rate_limit_error(exc):
    """判断错误是否由 B 站限流或风控触发。"""
    message = str(exc)
    return any(marker in message for marker in SEARCH_RATE_LIMIT_MARKERS)


class SearchPageFetcher:
    """抓取单个搜索页，并在多个线程之间共享限流退避时间。"""

    def __init__(
        self,
        search_function,
        keyword,
        cookie,
        mixin_key,
        page_size,
    ):
        self._search_function = search_function
        self._keyword = keyword
        self._cookie = cookie
        self._mixin_key = mixin_key
        self._page_size = page_size
        self._lock = threading.Lock()
        self._blocked_until = 0.0

    def _wait_for_gate(self):
        """等待共享风控冷却时间，避免其他线程继续发出请求。"""
        while True:
            with self._lock:
                wait_seconds = self._blocked_until - time.monotonic()
            if wait_seconds <= 0:
                return
            time.sleep(min(wait_seconds, 0.5))

    def _block_all_workers(self, delay_seconds):
        """把共享冷却时间延长到本轮退避结束时刻。"""
        target_time = time.monotonic() + delay_seconds
        with self._lock:
            if target_time > self._blocked_until:
                self._blocked_until = target_time

    def fetch(self, page_number):
        """抓取指定搜索页；风控时指数退避，非限流错误最多重试两次。"""
        for attempt in range(1, SEARCH_PAGE_ATTEMPTS + 1):
            self._wait_for_gate()
            try:
                return self._search_function(
                    self._keyword,
                    self._cookie,
                    self._mixin_key,
                    page=page_number,
                    page_size=self._page_size,
                )
            except RuntimeError as exc:
                if is_non_retryable_error(exc) or attempt == SEARCH_PAGE_ATTEMPTS:
                    raise

                if is_rate_limit_error(exc):
                    delay = min(
                        RATE_LIMIT_MAX_DELAY_SECONDS,
                        RATE_LIMIT_BASE_DELAY_SECONDS * (2 ** (attempt - 1)),
                    )
                    delay += random.uniform(0.15, 0.45)
                    self._block_all_workers(delay)
                else:
                    time.sleep(0.35 * attempt + random.uniform(0, 0.2))

        raise RuntimeError("搜索分页请求重试失败")


def fetch_pages_concurrently(fetcher, page_numbers, workers):
    """按原页码顺序返回结果；遇到风控时取消尚未开始的排队页。"""
    page_results = [None] * len(page_numbers)
    first_error = None

    with ThreadPoolExecutor(max_workers=workers) as executor:
        future_to_index = {
            executor.submit(fetcher.fetch, page_number): index
            for index, page_number in enumerate(page_numbers)
        }

        for future in as_completed(future_to_index):
            index = future_to_index[future]
            try:
                page_results[index] = future.result()
            except Exception as exc:
                if first_error is None:
                    first_error = exc
                if is_rate_limit_error(exc):
                    for pending in future_to_index:
                        pending.cancel()
                    break

    if first_error is not None:
        raise first_error

    return page_results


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
    parser.add_argument(
        "--workers",
        type=int,
        default=DEFAULT_SEARCH_WORKERS,
        help="全量搜索时的分页并发数",
    )
    parser.add_argument(
        "--max-pages",
        type=int,
        default=DEFAULT_MAX_PAGES,
        help=f"全量搜索最多抓取的页数（上限 {MAX_SEARCH_PAGES}）",
    )
    return parser


def main():
    """执行搜索并输出标准化视频列表。"""
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")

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

    workers = max(1, min(args.workers, MAX_SEARCH_WORKERS))
    max_pages = max(1, min(args.max_pages, MAX_SEARCH_PAGES))

    if str(BILIBILI_DIR) not in sys.path:
        sys.path.insert(0, str(BILIBILI_DIR))

    try:
        from bilibili_api import get_wbi_mixin_key, search_videos
        from crawler_common import clean_html_text
        from crawler_search import parse_search_video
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
                "error": f"无法加载 bilibili 搜索模块：{type(exc).__name__}: {exc}",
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

    items = []
    seen_bvids = set()
    total = 0
    num_pages = 0
    pages_fetched = 0
    try:
        cookie = get_cookie_header(state)
        mixin_key = get_wbi_mixin_key(cookie)
        page_fetcher = SearchPageFetcher(
            search_videos,
            keyword,
            cookie,
            mixin_key,
            args.page_size,
        )

        page_results = []
        if args.all_pages:
            first_data = page_fetcher.fetch(1)
            page_results.append(first_data)
            total = to_int(first_data.get("numResults"))
            num_pages = to_int(first_data.get("numPages"))
            total_pages = max(
                num_pages,
                math.ceil(total / args.page_size) if total else 1,
            )
            total_pages = max(1, min(total_pages, max_pages))
            remaining_pages = list(range(2, total_pages + 1))
            if remaining_pages:
                worker_count = max(1, min(workers, len(remaining_pages)))
                page_results.extend(
                    fetch_pages_concurrently(
                        page_fetcher,
                        remaining_pages,
                        worker_count,
                    )
                )
        else:
            page_results.append(page_fetcher.fetch(args.page))

        pages_fetched = len(page_results)
        for data in page_results:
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
                        "comment_count": to_int(
                            normalized.get("comment_count")
                        ),
                        "favorite_count": to_int(
                            normalized.get("favorite_count")
                        ),
                        "danmaku_count": to_int(
                            normalized.get("danmaku_count")
                        ),
                        "published_at": normalized.get("published_at") or "",
                    }
                )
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
