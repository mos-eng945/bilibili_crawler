"""Bilibili 公共接口、WBI 签名和输出路径工具。"""

import gzip
import hashlib
import http.client
import json
import threading
import time
import urllib.parse
import zlib
from pathlib import Path

from login import get_cookie_header, launch_browser, load_state

"""
前提: `sb ai不许改我这段`

url对象: urllib.parse.urlparse() 返回的对象，包含 scheme, netloc, path, params, query, fragment 等属性。split不含params

httpclient对象: 手动创建的connection连接对象后，调用request()方法发送请求，getresponse()方法获取响应对象，read()方法读取响应体字节。

path对象: pathlib.Path() 返回的对象，包含 name , stem, suffix ,parent ,path等属性。stem是文件名不带后缀，suffix是文件后缀名, path是完整路径,parent是父目录。

mixin_key: Bilibili WBI 签名使用的混合密钥用于签名。


"""


API_BASE = "https://api.bilibili.com"
USER_AGENT = "Mozilla/5.0"
REQUEST_TIMEOUT_SECONDS = 20


# Bilibili WBI 签名使用的字符重排表
MIXIN_KEY_ENC_TAB = [
    46,
    47,
    18,
    2,
    53,
    8,
    23,
    32,
    15,
    50,
    10,
    31,
    58,
    3,
    45,
    35,
    27,
    43,
    5,
    49,
    33,
    9,
    42,
    19,
    29,
    28,
    14,
    39,
    12,
    38,
    41,
    13,
    37,
    48,
    7,
    16,
    24,
    55,
    40,
    61,
    26,
    17,
    0,
    1,
    60,
    51,
    30,
    4,
    22,
    25,
    54,
    21,
    56,
    59,
    6,
    63,
    57,
    62,
    11,
    36,
    20,
    34,
    44,
    52,
]

_THREAD_LOCAL = (
    threading.local()
)  # 线程本地存储,保证每个线程都有自己的连接对象，避免多线程环境下的连接冲突

# 跨线程共享的轻量缓存：减少重复请求 nav（WBI 密钥）和 UP 主粉丝数
_CACHE_LOCK = threading.Lock()
_WBI_KEY_CACHE = {}
_WBI_KEY_TTL_SECONDS = 1800
_FOLLOWER_COUNT_CACHE = {}
_FOLLOWER_COUNT_TTL_SECONDS = 600


class _AdaptiveRateLimiter:
    """自适应限速器：正常时高吞吐放行，遇到风控/限流自动退避并逐步恢复。"""

    def __init__(self, initial_interval=0.0, max_interval=1.5):
        self._lock = threading.Lock()
        self._interval = float(initial_interval)
        self._max_interval = float(max_interval)
        self._next_allowed_time = 0.0
        self._success_streak = 0

    def acquire(self):
        """在需要限速时等待到允许发请求的时刻。"""
        wait_seconds = 0.0

        with self._lock:
            if self._interval > 0:
                now = time.monotonic()

                if now < self._next_allowed_time:
                    wait_seconds = self._next_allowed_time - now
                    self._next_allowed_time += self._interval
                else:
                    self._next_allowed_time = now + self._interval

        if wait_seconds > 0:
            time.sleep(wait_seconds)

    def record_success(self):
        """连续成功后逐步降低退避间隔，恢复吞吐。"""
        with self._lock:
            if self._interval <= 0:
                return

            self._success_streak += 1

            if self._success_streak >= 10:
                self._interval = self._interval * 0.7
                if self._interval < 0.02:
                    self._interval = 0.0
                self._success_streak = 0

    def record_rate_limit(self):
        """遇到 412/429/风控时提高请求间隔。"""
        with self._lock:
            self._success_streak = 0

            if self._interval <= 0:
                self._interval = 0.15
            else:
                self._interval = min(self._interval * 2.0, self._max_interval)

            self._next_allowed_time = time.monotonic() + self._interval


_RATE_LIMITER = _AdaptiveRateLimiter()


def clear_api_caches():
    """清空 WBI 密钥和粉丝数内存缓存（主要用于测试或切换账号）。"""
    with _CACHE_LOCK:
        _WBI_KEY_CACHE.clear()
        _FOLLOWER_COUNT_CACHE.clear()


def _cache_wbi_mixin_key(cookie, nav_data):
    """从 nav 响应中提取并缓存 WBI mixin_key，返回提取到的密钥或 None。"""
    wbi_img = nav_data.get("wbi_img") or {}
    img_url = wbi_img.get("img_url", "")
    sub_url = wbi_img.get("sub_url", "")

    img_key = Path(urllib.parse.urlparse(img_url).path).stem
    sub_key = Path(urllib.parse.urlparse(sub_url).path).stem

    if not img_key or not sub_key:
        return None

    raw_key = img_key + sub_key
    mixin_key = "".join(raw_key[index] for index in MIXIN_KEY_ENC_TAB)[:32]
    cookie_digest = hashlib.sha256(str(cookie or "").encode("utf-8")).hexdigest()

    with _CACHE_LOCK:
        _WBI_KEY_CACHE[cookie_digest] = (
            mixin_key,
            time.monotonic() + _WBI_KEY_TTL_SECONDS,
        )

    return mixin_key


def _get_cached_wbi_mixin_key(cookie):
    """读取未过期的 WBI mixin_key 缓存，未命中返回 None。"""
    cookie_digest = hashlib.sha256(str(cookie or "").encode("utf-8")).hexdigest()

    with _CACHE_LOCK:
        cached = _WBI_KEY_CACHE.get(cookie_digest)

    if cached is None:
        return None

    mixin_key, expires_at = cached

    if time.monotonic() >= expires_at:
        return None

    return mixin_key


def _get_thread_connections():
    """返回当前线程按 (scheme, host, port) 维护的连接映射表。"""
    connections = getattr(_THREAD_LOCAL, "connections", None)

    if connections is None:
        connections = {}
        _THREAD_LOCAL.connections = connections

    return connections


def _connection_key(parsed_url):
    """生成连接池键：(scheme, hostname, port)。"""
    return (parsed_url.scheme, parsed_url.hostname, parsed_url.port)


def _close_thread_connection(parsed_url=None):
    """关闭当前线程缓存的指定主机或全部 HTTP 连接。"""
    connections = getattr(_THREAD_LOCAL, "connections", None)

    if not connections:
        return

    if parsed_url is None:
        for connection in list(connections.values()):
            try:
                connection.close()
            except OSError:
                pass

        connections.clear()
        return

    key = _connection_key(parsed_url)
    connection = connections.pop(key, None)

    if connection is not None:
        try:
            connection.close()
        except OSError:
            pass


def _get_thread_connection(parsed_url):
    """按线程和目标主机复用 HTTP/HTTPS 长连接，返回 (connection, is_reused)。"""
    connections = _get_thread_connections()
    key = _connection_key(parsed_url)
    connection = connections.get(key)

    if connection is not None:
        return connection, True

    if parsed_url.scheme == "https":
        connection_class = http.client.HTTPSConnection
    else:
        connection_class = http.client.HTTPConnection

    connection = connection_class(
        parsed_url.hostname,
        parsed_url.port,
        timeout=REQUEST_TIMEOUT_SECONDS,
    )
    connections[key] = connection
    return connection, False


def _decompress_response(response_body, content_encoding):
    """按 Content-Encoding 解压 gzip/deflate 响应体。"""
    if not response_body or not content_encoding:
        return response_body

    encoding = content_encoding.lower()

    if "gzip" in encoding:
        return gzip.decompress(response_body)

    if "deflate" in encoding:
        try:
            return zlib.decompress(response_body)
        except zlib.error:
            return zlib.decompress(response_body, -zlib.MAX_WBITS)

    return response_body


def _request(url, cookie, accept="application/json, text/plain, */*"):
    """请求 Bilibili 接口，返回 (status code, 响应体原始字节)。"""
    parsed_url = urllib.parse.urlsplit(url)
    path = parsed_url.path or "/"

    if parsed_url.query:
        path = f"{path}?{parsed_url.query}"

    headers = {
        "Cookie": cookie,
        "User-Agent": USER_AGENT,
        "Referer": "https://www.bilibili.com/",
        "Accept": accept,
        "Accept-Encoding": "gzip, deflate",
        "Connection": "keep-alive",
    }

    _RATE_LIMITER.acquire()

    # 复用的长连接可能被服务端空闲关闭，此时立即重建一次连接重试，不白白触发外层 sleep
    status = 0
    response_body = b""
    content_encoding = ""

    for attempt in range(2):
        connection, is_reused = _get_thread_connection(parsed_url)

        try:
            connection.request("GET", path, headers=headers)
            response = connection.getresponse()
            response_body = response.read()
            status = response.status
            content_encoding = response.getheader("Content-Encoding") or ""
            break
        except (OSError, http.client.HTTPException) as exc:
            _close_thread_connection(parsed_url)

            if is_reused and attempt == 0:
                continue

            raise RuntimeError(f"请求失败：{url}") from exc

    try:
        response_body = _decompress_response(response_body, content_encoding)
    except OSError as exc:
        _close_thread_connection(parsed_url)
        raise RuntimeError(f"响应解压失败：{url}") from exc

    if status in (412, 429):
        _RATE_LIMITER.record_rate_limit()

    if status >= 400:
        error_body = response_body.decode("utf-8", errors="replace")
        raise RuntimeError(f"请求失败：HTTP {status}\n{error_body}")

    _RATE_LIMITER.record_success()
    return status, response_body


def request_json(url, cookie) -> dict:  # pyright: ignore[reportReturnType]
    """json.loads() 会自动解析byte，返回 data 字段的字典。"""
    parsed_url = urllib.parse.urlsplit(url)
    status, response_body = _request(url, cookie)

    try:
        data = json.loads(response_body)
    except (TypeError, json.JSONDecodeError) as exc:
        _close_thread_connection(parsed_url)
        raise RuntimeError(f"请求或解析失败：HTTP {status} {url}") from exc

    code = data.get("code")

    if code != 0:
        if code in (-412, -509, -799):
            _RATE_LIMITER.record_rate_limit()

        raise RuntimeError(
            f"Bilibili 接口返回错误：code={code} "
            f"message={data.get('message')}"
        )

    return data.get("data", {})


def get_wbi_mixin_key(cookie):
    """生成32位mixin_key，用于 WBI 签名（带进程级短期缓存）。"""
    cached_key = _get_cached_wbi_mixin_key(cookie)

    if cached_key is not None:
        return cached_key

    nav = request_json(f"{API_BASE}/x/web-interface/nav", cookie)
    mixin_key = _cache_wbi_mixin_key(cookie, nav)

    if not mixin_key:
        raise RuntimeError("无法取得 WBI 密钥，登录状态无效")

    return mixin_key


def sign_wbi_params(params, mixin_key):
    """生成 WBI 签名。"""
    signed_params = {**params, "wts": int(time.time())}
    query = urllib.parse.urlencode(sorted(signed_params.items()))
    w_rid = hashlib.md5(f"{query}{mixin_key}".encode()).hexdigest()
    return f"{query}&w_rid={w_rid}"


def build_url(path, params):
    """把接口路径和参数(urlencode)拼成可直接访问的完整 URL。"""
    if not params:
        return f"{API_BASE}{path}"
    query = urllib.parse.urlencode(params)
    return f"{API_BASE}{path}?{query}"


def build_wbi_url(path, params, mixin_key):
    """把需要 WBI 签名的接口拼成可直接访问的完整 URL。"""
    return f"{API_BASE}{path}?{sign_wbi_params(params, mixin_key)}"


def request_wbi_json(path, params, cookie, mixin_key):
    """请求需要 WBI 签名的 JSON 接口。"""
    return request_json(build_wbi_url(path, params, mixin_key), cookie)


def get_video_pages(bvid, cookie):
    """取得视频的所有分 P。"""
    data = get_video_info(bvid, cookie)

    return data.get("pages", [])


def get_up_follower_count(mid, cookie):
    """取得 UP 主的粉丝数（带短期内存缓存，避免同 UP 重复请求）。"""
    cache_key = str(mid)

    with _CACHE_LOCK:
        cached = _FOLLOWER_COUNT_CACHE.get(cache_key)

    if cached is not None:
        follower_count, expires_at = cached

        if time.monotonic() < expires_at:
            return follower_count

    query = urllib.parse.urlencode({"vmid": mid})
    data = request_json(f"{API_BASE}/x/relation/stat?{query}", cookie)
    follower_count = data.get("follower", 0)

    with _CACHE_LOCK:
        _FOLLOWER_COUNT_CACHE[cache_key] = (
            follower_count,
            time.monotonic() + _FOLLOWER_COUNT_TTL_SECONDS,
        )

    return follower_count


def get_video_info(bvid, cookie):
    """取得视频信息。"""
    # data: 接口返回的顶层数据
    # ├── bvid: 当前视频的 BV 号
    # ├── title: 当前视频的标题
    # ├── owner: 当前视频的 UP 主信息
    # ├── stat: 当前视频的统计数据
    # ├── pages: 当前视频自己的分 P 列表
    # └── ugc_season: 当前视频所属的合集信息
    #     └── sections: 合集下的分区列表
    #         └── episodes: 分区下的视频列表
    #             ├── bvid: 合集内某个视频的 BV 号
    #             ├── pages: 该视频自己的分 P 列表
    #             ├── bvid: 合集内下一个视频的 BV 号
    #             ├── pages: 下一个视频自己的分 P 列表
    #             └── ...: 继续包含后续视频
    query = urllib.parse.urlencode({"bvid": bvid})  # 把字典变成 URL 参数 bvid=BV1
    return request_json(f"{API_BASE}/x/web-interface/view?{query}", cookie)


def search_videos(keyword, cookie, mixin_key, page=1, page_size=50):
    """按关键词搜索视频。
    # data: 接口返回的顶层数据
        # ├── seid: 本次搜索的会话 ID
        # ├── page: 当前页码
        # ├── pagesize: 每页结果数
        # ├── numResults: 结果总数
        # ├── numPages: 总页数
        # ├── suggest_keyword: 推荐搜索词
        # ├── rqt_type: 请求类型（search）
        # ├── exp_list: 命中的实验分组
        # ├── is_hit_web_inf: 是否命中网页信息
        # ├── egg_hit: 彩蛋命中标记
        # ├── result: 视频结果列表
        # │   └── []: 单个视频
        # │       ├── type: 结果类型（video）
        # │       ├── id / aid: 视频 AV 号
        # │       ├── bvid: 视频 BV 号
        # │       ├── title: 标题，关键词带 <em> 高亮标签
        # │       ├── description: 视频简介
        # │       ├── author / mid / upic: UP 主昵称、UID、头像
        # │       ├── typeid / typename: 分区编号和分区名
        # │       ├── arcurl: 视频播放页地址
        # │       ├── pic: 视频封面
        # │       ├── tag: 标签，逗号分隔
        # │       ├── play / danmaku / like / review / favorites: 播放、弹幕、点赞、评论、收藏数
        # │       ├── duration: 时长，格式 mm:ss
        # │       ├── pubdate / senddate: 发布时间和入库时间
        # │       ├── hit_columns: 关键词命中的字段
        # │       └── ...: 直播、付费、角标等其余字段
        # ├── show_column: 是否显示列表面板
        # ├── in_black_key: 是否命中黑名单
        # ├── in_white_key: 是否命中白名单
        # └── next: 下一页页码
    """
    keyword = keyword.strip()

    if not keyword:
        raise ValueError("搜索关键词不能为空")

    data = request_wbi_json(
        "/x/web-interface/wbi/search/type",
        {
            "search_type": "video",
            "keyword": keyword,
            "page": page,
            "page_size": page_size,
        },
        cookie,
        mixin_key,
    )

    # 风控会返回 code=0 但没有 result，只给一个 v_voucher 挑战
    if data.get("v_voucher") and not data.get("result"):
        _RATE_LIMITER.record_rate_limit()
        raise RuntimeError("搜索触发 Bilibili 风控（v_voucher），请降低并发后重试")

    return data


def get_user_videos(
    mid,
    cookie,
    mixin_key,
    page=1,
    page_size=50,
    order="pubdate",
):
    """按 UP 主 MID 分页取得公开视频。
    # data: 接口返回的顶层数据
       # ├── list: UP 主空间内容
       # │   ├── vlist: 视频列表
       # │   │   └── []: 单个视频
       # │   │       ├── bvid / aid: 视频 BV 号和 AV 号
       # │   │       ├── title: 视频标题
       # │   │       ├── author / mid: UP 主昵称和 UID
       # │   │       ├── created: 发布时间戳
       # │   │       ├── length: 时长，格式 mm:ss
       # │   │       ├── pic: 视频封面
       # │   │       ├── description: 视频简介
       # │   │       ├── play / comment / video_review: 播放、评论、弹幕数
       # │   │       ├── review: 点评数，通常为 0
       # │   │       ├── typeid: 分区编号
       # │   │       ├── copyright: 版权标记，1 自制 2 转载
       # │   │       ├── is_union_video / is_live_playback / is_lesson_video: 联合投稿、直播回放、课程视频标记
       # │   │       └── ...: 充电、跳转、属性等其余字段
       # │   ├── tlist: 按分区聚合的投稿数量
       # │   │   └── {tid}: 分区统计
       # │   │       ├── tid: 分区编号
       # │   │       ├── name: 分区名
       # │   │       └── count: 该分区视频数
       # │   └── slist: 合集/系列列表，无合集时为空
       # ├── page: 分页信息
       # │   ├── pn: 当前页码
       # │   ├── ps: 每页数量
       # │   └── count: 该 UP 主公开视频总数
       # ├── episodic_button: 合集播放入口
       # │   ├── text: 按钮文字（如“播放全部”）
       # │   └── uri: 播放列表地址
       # ├── is_risk: 是否触发风控
       # ├── gaia_res_type: 风控类型
       # └── gaia_data: 风控附加数据

    """
    try:
        mid = int(mid)
    except (TypeError, ValueError) as exc:
        raise ValueError("UP 主 MID 必须是数字") from exc

    if mid <= 0:
        raise ValueError("UP 主 MID 必须大于 0")

    return request_wbi_json(
        "/x/space/wbi/arc/search",
        {
            "mid": mid,
            "pn": page,
            "ps": page_size,
            # order: pubdate 最新发布 / click 最多播放 / stow 最多收藏
            "order": order,
        },
        cookie,
        mixin_key,
    )


def get_hot_search(cookie, limit=10):
    """取得 Bilibili 搜索热搜列表。"""
    limit = int(limit)

    if limit < 1:
        limit = 1

    if limit > 50:
        limit = 50

    query = urllib.parse.urlencode({"limit": limit})
    data = request_json(
        f"{API_BASE}/x/web-interface/search/square?{query}",
        cookie,
    )

    # data: 接口返回的顶层数据
    # └── trending: 热搜榜单
    #     ├── title: 榜单标题（bilibili热搜）
    #     ├── trackid: 榜单追踪 ID
    #     ├── list: 热搜词列表
    #     │   └── []: 单个热搜词
    #     │       ├── keyword: 搜索关键词
    #     │       ├── show_name: 展示名称
    #     │       ├── icon: 右侧图标地址
    #     │       ├── uri: 点击跳转地址
    #     │       ├── goto: 跳转类型
    #     │       └── heat_score: 热度值
    #     └── top_list: 置顶热搜列表
    #         └── []: 置顶条目，字段同 list 并附带 pos、hot_id 等
    return (data.get("trending") or {}).get("list") or []


def _extract_subtitle_tracks(data):
    """从播放器响应中取得字幕轨道。"""
    subtitle = data.get("subtitle", {})
    return subtitle.get("subtitles") or subtitle.get("list") or []


def get_player_subtitles(bvid, cid, cookie, mixin_key):
    """取得指定分 P 的字幕列表。"""
    data = request_wbi_json(
        "/x/player/wbi/v2",
        {"bvid": bvid, "cid": cid},
        cookie,
        mixin_key,
    )

    return _extract_subtitle_tracks(data)


# 评论接口的页面位置编号，仅用于埋点，不影响数据过滤
COMMENT_WEB_LOCATION = 1315875


def fetch_comment_page(oid, cursor, cookie, mixin_key, mode, page_size):
    """请求一页一级评论（WBI 游标分页）。

    参数：
        oid: 视频 aid。
        cursor: 上一页响应里的 data["cursor"]，首页传空字典。
        mode: 2 时间顺序，3 热门。
        page_size: 每页条数。
    """
    next_offset = (cursor.get("pagination_reply") or {}).get("next_offset") or ""
    params = {
        "oid": oid,
        "type": 1,
        "mode": mode,
        "next": cursor.get("next", 0),
        "ps": page_size,
        "pagination_str": json.dumps(
            {"offset": next_offset},
            separators=(",", ":"),
        ),
        "plat": 1,  # 网页端发送
        "web_location": COMMENT_WEB_LOCATION,
    }

    return request_wbi_json("/x/v2/reply/wbi/main", params, cookie, mixin_key)


# 弹幕分段接口每段覆盖 360 秒（6 分钟），segment_index 从 1 开始
DANMAKU_SEGMENT_SECONDS = 360
DANMAKU_SEGMENT_MS = DANMAKU_SEGMENT_SECONDS * 1000
# 播放器弹幕模块的页面位置编号，仅用于埋点，不影响数据过滤
DANMAKU_WEB_LOCATION = 1315873


def fetch_danmaku_segment(oid, aid, segment_index, cookie, mixin_key):
    """请求一个弹幕分段，返回 Protobuf 原始字节。

    使用播放器当前的 `/x/v2/dm/wbi/web/seg.so` 接口：
        oid: 分 P 的 cid。
        aid: 视频 aid，对应接口的 pid。
        segment_index: 第几段，从 1 开始。
        ps / pe: 该段的起止时间，单位毫秒，接口会按这个窗口过滤弹幕。

    分段越界时接口返回 HTTP 304，这里统一按空字节处理。
    """
    params = {
        "type": 1,
        "oid": oid,
        "pid": aid,
        "segment_index": segment_index,
        "pull_mode": 1,
        "ps": (segment_index - 1) * DANMAKU_SEGMENT_MS,
        "pe": segment_index * DANMAKU_SEGMENT_MS,
        "web_location": DANMAKU_WEB_LOCATION,
    }

    status, response_body = _request(
        build_wbi_url("/x/v2/dm/wbi/web/seg.so", params, mixin_key), cookie
    )

    if status == 304:
        return b""

    return response_body


# 调试代码
def open_in_browser(url=None, state=None, headless=False):
    """用 Playwright 打开接口地址。
     默认带cookie登录状态，方便调试接口返回的 JSON 数据。
    参数：
        url: 要打开的完整 URL，若为 None 则使用 build_url(...) 构建。
        state: Playwright 的 storage_state.json 内容，若为 None 则从本地加载。
        headless: 是否无头模式运行浏览器，默认 False。
    """

    if not url:
        raise ValueError(f"URL 不能为空，请先调用 build_url(...)")

    if state is None:
        state = load_state()

    print("浏览器前往:", url)

    from playwright.sync_api import sync_playwright

    with sync_playwright() as pw:
        browser = launch_browser(pw, headless=headless)

        if state:
            context = browser.new_context(storage_state=state)
        else:
            context = browser.new_context()

        page = context.new_page()

        page.goto(url)

        input("按回车关闭浏览器...")
        browser.close()


if __name__ == "__main__":
    cookie = get_cookie_header()
    open_in_browser(build_url("/x/web-interface/nav", {}))
    # print("获取 WBI 混合密钥:" + get_wbi_mixin_key(cookie))

    # print(
    #     "签名参数:",
    #     sign_wbi_params(
    #         {"bvid": "BV1UT42167xb", "page": 1},
    #         get_wbi_mixin_key(cookie),
    #     ),
    # )

    open_in_browser(build_url("/x/web-interface/view", {"bvid": "BV1UT42167xb"}))

    open_in_browser(build_url("/x/relation/stat", {"vmid": "2043250564"}))

    open_in_browser(
        build_wbi_url(
            "/x/space/wbi/arc/search",
            {
                "mid": "2043250564",
                "order": "click",
                "pg": 2,
                "ps": 50,
            },
            get_wbi_mixin_key(cookie),
        )
    )

    open_in_browser(
        build_url(
            "/x/web-interface/search/square",
            {
                "limit": 50,
            },
        )
    )
    open_in_browser(
        build_wbi_url(
            "/x/web-interface/wbi/search/type",
            {
                "search_type": "video",
                "keyword": "python",
                "page": 1,
                "page_size": 50,
            },
            get_wbi_mixin_key(cookie),
        )
    )

    open_in_browser(
        build_wbi_url(
            "/x/v2/reply/wbi/main",
            {
                "oid": "1706416465",
                "offset": "CAEiAggC",
                "type": 1,
                "mode": 3,
                "ps": 30,
            },
            get_wbi_mixin_key(cookie),
        )
    )
