"""从子进程环境变量读取当前用户专属的 Bilibili Cookie，不读取本机全局登录态文件。"""

import os


COOKIE_ENV_KEY = "BILIBILI_USER_COOKIE"


def load_user_cookie_state():
    """把环境变量 BILIBILI_USER_COOKIE 解析为 Playwright 兼容的 state 结构。

    未提供或格式为空时返回 None。
    """
    raw_cookie = str(os.environ.get(COOKIE_ENV_KEY) or "").strip()
    if not raw_cookie:
        return None

    cookies = []
    for segment in raw_cookie.split(";"):
        part = segment.strip()
        if not part or "=" not in part:
            continue
        name, value = part.split("=", 1)
        name = name.strip()
        value = value.strip()
        if not name:
            continue
        cookies.append(
            {
                "name": name,
                "value": value,
                "domain": ".bilibili.com",
                "path": "/",
                "expires": -1,
            }
        )

    if not cookies:
        return None

    return {
        "cookies": cookies,
        "origins": [],
    }
