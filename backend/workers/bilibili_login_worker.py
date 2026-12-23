"""在独立子进程中复用 crawler/login.py 启动本机浏览器登录 Bilibili 并自动提取 Cookie。"""

import argparse
import json
import os
import sys
import time
import urllib.request
from pathlib import Path


ROOT_DIR = Path(__file__).resolve().parents[2]
BILIBILI_DIR = Path(
    os.environ.get("BILIBILI_CRAWLER_DIR") or ROOT_DIR / "crawler"
)
RESULT_PREFIX = "CRAWLER_RESULT="
INITIAL_DELAY_SECONDS = 2.0
POLL_INTERVAL_SECONDS = 2.0
BROWSER_CLOSED_KEYWORDS = (
    "target page, context or browser has been closed",
    "browser has been closed",
    "target closed",
)


def is_browser_closed(browser, context):
    """检查浏览器连接或页面是否已经关闭。"""
    try:
        if not browser.is_connected():
            return True
        if len(context.pages) == 0:
            return True
    except Exception:
        return True
    return False


def is_browser_closed_error(exc, browser, context):
    """区分浏览器主动关闭与 Playwright 其他运行时异常。"""
    if is_browser_closed(browser, context):
        return True

    message = str(exc).lower()
    for keyword in BROWSER_CLOSED_KEYWORDS:
        if keyword in message:
            return True
    return False


def emit_result(result):
    """输出机器可解析的 JSON 结果行。"""
    print(
        RESULT_PREFIX + json.dumps(result, ensure_ascii=False),
        flush=True,
    )


def verify_cookie_online(cookie_header):
    """请求 Bilibili nav 接口校验登录态，成功时返回用户信息字典，未登录返回 None。"""
    request = urllib.request.Request(
        "https://api.bilibili.com/x/web-interface/nav",
        headers={
            "Cookie": cookie_header,
            "User-Agent": "Mozilla/5.0",
        },
    )

    try:
        with urllib.request.urlopen(request, timeout=10) as response:
            data = json.load(response)
    except (OSError, ValueError):
        return None

    nav_data = data.get("data") or {}
    if nav_data.get("isLogin") is True:
        return {
            "mid": int(nav_data.get("mid") or 0),
            "uname": str(nav_data.get("uname") or "").strip(),
        }

    return None


def build_parser():
    """创建浏览器登录子进程参数解析器。"""
    parser = argparse.ArgumentParser(description="Bilibili 浏览器登录获取 Cookie")
    parser.add_argument(
        "--timeout",
        type=int,
        default=300,
        help="等待人工扫码登录的最大秒数",
    )
    parser.add_argument(
        "--poll-interval",
        type=float,
        default=POLL_INTERVAL_SECONDS,
        help="轮询检查登录状态的间隔秒数",
    )
    return parser


def main():
    """启动本机浏览器，自动轮询登录状态并在成功后保存状态文件与返回 Cookie。"""
    args = build_parser().parse_args()
    timeout_seconds = max(30, min(600, int(args.timeout)))
    poll_interval = max(1.0, min(60.0, float(args.poll_interval)))

    if str(BILIBILI_DIR) not in sys.path:
        sys.path.insert(0, str(BILIBILI_DIR))

    try:
        from login import get_cookie_header, has_cookie, launch_browser
        from playwright.sync_api import sync_playwright
    except Exception as exc:
        emit_result(
            {
                "ok": False,
                "error_code": "crawler_import_failed",
                "error": f"无法加载浏览器登录依赖：{type(exc).__name__}: {exc}",
            }
        )
        return 1

    deadline = time.monotonic() + timeout_seconds

    try:
        with sync_playwright() as playwright:
            browser = launch_browser(playwright, headless=False)
            context = browser.new_context()
            page = context.new_page()
            page.goto("https://www.bilibili.com/", wait_until="domcontentloaded")
            time.sleep(INITIAL_DELAY_SECONDS)

            while time.monotonic() < deadline:
                if is_browser_closed(browser, context):
                    emit_result(
                        {
                            "ok": False,
                            "error_code": "browser_closed",
                            "error": "浏览器已关闭，登录已取消",
                        }
                    )
                    return 4

                try:
                    # 仅读取 Cookie，不调用 storage_state()，避免读取 localStorage 引起页面闪烁干扰扫码。
                    cookies = context.cookies()
                except Exception as exc:
                    if is_browser_closed_error(exc, browser, context):
                        emit_result(
                            {
                                "ok": False,
                                "error_code": "browser_closed",
                                "error": "浏览器已关闭，登录已取消",
                            }
                        )
                        return 4

                    emit_result(
                        {
                            "ok": False,
                            "error_code": "browser_login_failed",
                            "error": f"读取浏览器 Cookie 失败：{type(exc).__name__}: {exc}",
                        }
                    )
                    return 1

                state = {"cookies": cookies}

                if has_cookie(state):
                    cookie_header = get_cookie_header(state)
                    account_info = verify_cookie_online(cookie_header)
                    if account_info is not None:
                        browser.close()
                        emit_result(
                            {
                                "ok": True,
                                "cookie_value": cookie_header,
                                "uname": account_info["uname"],
                                "mid": account_info["mid"],
                            }
                        )
                        return 0

                time.sleep(poll_interval)

            browser.close()
            emit_result(
                {
                    "ok": False,
                    "error_code": "login_timeout",
                    "error": f"等待登录超过 {timeout_seconds} 秒，已取消",
                }
            )
            return 5
    except Exception as exc:
        emit_result(
            {
                "ok": False,
                "error_code": "browser_login_failed",
                "error": f"浏览器登录失败：{type(exc).__name__}: {exc}",
            }
        )
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
