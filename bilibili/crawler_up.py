"""Bilibili UP 主全部公开视频采集。"""

import math
from pathlib import Path

from bilibili_api import (
    get_up_follower_count,
    get_user_videos,
    get_video_info,
)
from config import UP_OUTPUT_DIR
from crawler_common import (
    SEARCH_COLUMNS,
    SEARCH_DEFAULT_WORKERS,
    SEARCH_MAX_WORKERS,
    build_video_row,
    format_published_at,
    normalize_url,
    parse_duration_seconds,
    request_with_retry,
    run_timestamp,
    run_concurrently,
    safe_filename,
    timestamped_path,
    write_csv,
)
from crawler_for import DETAIL_DEFAULT_WORKERS, crawl_bvids

USER_VIDEO_DEFAULT_PAGE_SIZE = 50
USER_VIDEO_MAX_PAGE_SIZE = 50


def fetch_video_info_safely(bvid, cookie):
    """请求视频详情，失败时返回 None。"""
    try:
        return request_with_retry(get_video_info, bvid, cookie)
    except RuntimeError as exc:
        print(f"视频 {bvid} 详情获取失败，使用搜索结果：{exc}")
        return None


def fetch_follower_count_safely(mid, author, cookie):
    """请求作者粉丝数，失败时返回 0。"""
    try:
        return request_with_retry(get_up_follower_count, mid, cookie)
    except RuntimeError as exc:
        print(f"作者 {author or mid} 粉丝数获取失败：{exc}")
        return 0


def get_up_dir(mid, name="", root=None, run_time=None):
    """生成 UP 主视频目录：`up/{MID}+{名字}/`。"""
    root = root or UP_OUTPUT_DIR
    name = safe_filename(str(name or "").strip(), max_length=30)
    timestamp = run_time or run_timestamp()

    if not name:
        name = "未知UP主"

    return Path(root) / f"{mid}+{name}+{timestamp}"


def parse_user_video(
    item,
    video_info=None,
    author_follower_count=0,
):
    """把 UP 主空间中的视频条目转换成 CSV 行。"""
    author = item.get("author")
    mid = item.get("mid")
    partition = item.get("typename") or item.get("tname") or ""
    tags = item.get("tag") or item.get("tags") or ""
    duration_seconds = parse_duration_seconds(
        item.get("duration") or item.get("length")
    )
    cover_url = normalize_url(item.get("pic") or item.get("cover"))
    like = item.get("like") or 0
    comment_count = item.get("review") or 0
    favorite_count = item.get("favorites") or 0
    share_count = item.get("share") or 0
    play_count = item.get("play") or 0
    danmaku_count = item.get("video_review") or 0
    published_at = format_published_at(item.get("created") or item.get("pubdate"))

    if video_info:
        owner = video_info.get("owner") or {}
        stat = video_info.get("stat") or {}
        author = owner.get("name") or author
        mid = owner.get("mid") or mid
        like = stat.get("like") or like
        comment_count = stat.get("reply") or comment_count
        favorite_count = stat.get("favorite") or favorite_count
        share_count = stat.get("share") or share_count
        play_count = stat.get("view") or play_count
        danmaku_count = stat.get("danmaku") or danmaku_count
        partition = video_info.get("tname") or partition
        tags = video_info.get("tag") or tags
        duration_seconds = parse_duration_seconds(
            video_info.get("duration") or duration_seconds
        )
        cover_url = normalize_url(video_info.get("pic") or cover_url)
        published_at = format_published_at(
            video_info.get("pubdate") or item.get("created")
        )

    return build_video_row(
        bvid=item.get("bvid"),
        title=item.get("title"),
        published_at=published_at,
        author=author,
        mid=mid,
        partition=partition,
        tags=tags,
        duration_seconds=duration_seconds,
        cover_url=cover_url,
        like=like,
        comment_count=comment_count,
        favorite_count=favorite_count,
        share_count=share_count,
        author_follower_count=author_follower_count,
        play_count=play_count,
        danmaku_count=danmaku_count,
    )


def fetch_user_video_items(
    mid,
    cookie,
    mixin_key,
    page_size=USER_VIDEO_DEFAULT_PAGE_SIZE,
    workers=SEARCH_DEFAULT_WORKERS,
):
    """取得 UP 主公开视频的全部分页并按 BV 号去重。"""
    first_page = request_with_retry(
        get_user_videos,
        mid,
        cookie,
        mixin_key,
        page=1,
        page_size=page_size,
    )

    if not isinstance(first_page, dict):
        raise RuntimeError("UP 主视频接口返回格式异常")

    if first_page.get("is_risk"):
        raise RuntimeError("Bilibili 返回风控提示，请稍后重试")

    page_info = first_page.get("page")

    if not isinstance(page_info, dict):
        page_info = {}

    total_results = int(page_info.get("count") or 0)
    total_pages = max(1, math.ceil(total_results / page_size))
    page_numbers = list(range(2, total_pages + 1))

    def fetch_page(current_page):
        return request_with_retry(
            get_user_videos,
            mid,
            cookie,
            mixin_key,
            page=current_page,
            page_size=page_size,
        )

    page_results = [first_page]
    page_results.extend(
        run_concurrently(
            fetch_page,
            page_numbers,
            workers,
            "UP 主视频页",
        )
    )

    items = []
    seen_bvids = set()

    for data in page_results:
        if not isinstance(data, dict):
            continue

        if data.get("is_risk"):
            raise RuntimeError("Bilibili 返回风控提示，请稍后重试")

        list_data = data.get("list")

        if not isinstance(list_data, dict):
            continue

        for item in list_data.get("vlist") or []:
            bvid = item.get("bvid", "")

            if not bvid or bvid in seen_bvids:
                continue

            seen_bvids.add(bvid)
            items.append(item)

    return items, total_results


class UpVideosCrawler:
    """采集 UP 主全部公开视频并保存为 CSV。"""

    def __init__(
        self,
        session,
        mid,
        output_root=None,
        page_size=USER_VIDEO_DEFAULT_PAGE_SIZE,
        workers=SEARCH_DEFAULT_WORKERS,
        with_details=False,
        detail_workers=DETAIL_DEFAULT_WORKERS,
    ):
        self.session = session

        try:
            self.mid = int(mid)
        except (TypeError, ValueError) as exc:
            raise ValueError("UP 主 MID 必须是数字") from exc

        if self.mid <= 0:
            raise ValueError("UP 主 MID 必须大于 0")

        self.output_root = output_root
        self.page_size = int(page_size)
        if self.page_size < 1:
            self.page_size = 1
        if self.page_size > USER_VIDEO_MAX_PAGE_SIZE:
            self.page_size = USER_VIDEO_MAX_PAGE_SIZE

        self.workers = int(workers)
        if self.workers < 1:
            self.workers = 1
        if self.workers > SEARCH_MAX_WORKERS:
            self.workers = SEARCH_MAX_WORKERS

        self.with_details = bool(with_details)
        self.detail_workers = int(detail_workers)
        if self.detail_workers < 1:
            self.detail_workers = 1
        if self.detail_workers > SEARCH_MAX_WORKERS:
            self.detail_workers = SEARCH_MAX_WORKERS

    def crawl_details(
        self,
        bvids,
        output_root=None,
        prefetched_infos=None,
        prefetched_followers=None,
    ):
        """按配置并发采集 BVID 的信息、字幕、弹幕和一级评论。"""
        if output_root is None:
            output_root = self.output_root

        if output_root is None:
            output_root = UP_OUTPUT_DIR

        return crawl_bvids(
            bvids,
            self.session,
            output_root=output_root,
            workers=self.detail_workers,
            prefetched_infos=prefetched_infos,
            prefetched_followers=prefetched_followers,
        )

    def run(self):
        items, total_results = fetch_user_video_items(
            self.mid,
            self.session.cookie,
            self.session.mixin_key,
            page_size=self.page_size,
            workers=self.workers,
        )

        if not items:
            # 接口对不存在的 MID 也可能返回 code=0 + 空列表，不能当成功
            raise RuntimeError(f"UP 主 {self.mid} 没有公开视频，或该 MID 不存在")

        follower_count = fetch_follower_count_safely(
            self.mid,
            "",
            self.session.cookie,
        )
        bvids = []
        for item in items:
            bvid = str(item.get("bvid") or "").strip()
            if bvid:
                bvids.append(bvid)

        video_infos = run_concurrently(
            lambda bvid: fetch_video_info_safely(
                bvid,
                self.session.cookie,
            ),
            bvids,
            self.workers,
            "视频详情",
        )
        rows = [
            parse_user_video(
                item,
                video_info,
                follower_count,
            )
            for item, video_info in zip(items, video_infos)
        ]

        if rows:
            up_name = str(rows[0].get("author") or "").strip()
        else:
            up_name = ""

        output_dir = get_up_dir(self.mid, up_name, self.output_root)
        output_dir.mkdir(parents=True, exist_ok=True)

        output_path = timestamped_path(output_dir, "videos", len(rows))
        write_csv(output_path, SEARCH_COLUMNS, rows)

        print(
            f"UP 主 {self.mid} 视频采集完成："
            f"保存 {len(rows)} 条，接口共 {total_results} 条；"
            f"已保存到 {output_path}"
        )

        if self.with_details and bvids:
            prefetched_infos = {}
            prefetched_followers = {}

            for bvid, info in zip(bvids, video_infos):
                if info:
                    prefetched_infos[bvid] = info
                prefetched_followers[bvid] = follower_count

            self.crawl_details(
                bvids,
                output_dir / "视频详情",
                prefetched_infos=prefetched_infos,
                prefetched_followers=prefetched_followers,
            )

        return output_path
