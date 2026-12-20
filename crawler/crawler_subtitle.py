"""
Bilibili 字幕下载器。

整体思路：
1. 从登录状态生成请求 Cookie。
2. 通过 nav 接口取得 WBI 密钥，并为接口参数生成签名。
3. 获取视频分 P 和可用字幕列表。
4. 下载字幕 JSON，同时转换成 SRT 文本并保存到视频目录。
"""

import argparse
from concurrent.futures import ThreadPoolExecutor
import json

from bilibili_api import (
    _request,
    get_player_subtitles,
)
from config import DEFAULT_BVID, parse_page_range
from crawler_common import log, request_with_retry, safe_filename, write_json
from login import ensure_login
from session import VideoSession

SUBTITLE_PAGE_WORKERS = 4


def download_subtitle_json(url, cookie):
    """下载字幕正文 JSON（复用长连接和 gzip 压缩）。"""
    if url.startswith("//"):
        url = f"https:{url}"

    try:
        _, response_body = _request(url, cookie)
        return json.loads(response_body)
    except (RuntimeError, OSError, json.JSONDecodeError) as exc:
        raise RuntimeError(f"字幕文件下载失败：{url}") from exc


def format_srt_timestamp(seconds):
    """把秒数转换成 SRT 时间格式。"""
    total_milliseconds = max(0, round(float(seconds) * 1000))
    hours, remainder = divmod(total_milliseconds, 3_600_000)
    minutes, remainder = divmod(remainder, 60_000)
    secs, milliseconds = divmod(remainder, 1000)
    return f"{hours:02d}:{minutes:02d}:{secs:02d},{milliseconds:03d}"


def subtitle_to_srt(subtitle):
    """把 Bilibili 字幕 JSON 转换成 SRT 文本。"""
    blocks = []

    for index, item in enumerate(subtitle.get("body", []), start=1):
        content = str(item.get("content", "")).replace("\r\n", "\n").strip()
        blocks.append(
            "\n".join(
                [
                    str(index),
                    (
                        f"{format_srt_timestamp(item.get('from', 0))} --> "
                        f"{format_srt_timestamp(item.get('to', 0))}"
                    ),
                    content,
                ]
            )
        )

    return "\n\n".join(blocks).strip() + "\n"


def save_subtitle(
    video_dir,
    bvid,
    cid,
    page_number,
    part,
    subtitle_item,
    subtitle_data,
    structured_output=False,
):
    """保存字幕 JSON，并同时生成 SRT。"""
    language = safe_filename(subtitle_item.get("lan") or "unknown")

    video_dir.mkdir(parents=True, exist_ok=True)

    if structured_output:
        language_dir = video_dir / "subtitles" / language
        language_dir.mkdir(parents=True, exist_ok=True)
        json_path = language_dir / f"p{page_number}.json"
        srt_path = language_dir / f"p{page_number}.srt"
    else:
        base_name = f"subtitle_{bvid}_p{page_number}_{language}"
        json_path = video_dir / f"{base_name}.json"
        srt_path = video_dir / f"{base_name}.srt"

    # cid 标识当前分 P 的播放内容；同一视频的不同分 P 使用不同 cid,公用一个bvid。
    # page 和 part 用于阅读，language 是轨道代码，language_name 仅用于展示。
    # 原始字幕正文位于 subtitle["body"]，后续可据此重建 SRT。
    payload = {
        "bvid": bvid,
        "cid": cid,
        "page": page_number,
        "part": part,
        "language": subtitle_item.get("lan"),
        "language_name": subtitle_item.get("lan_doc"),
        "subtitle": subtitle_data,
    }

    write_json(json_path, payload)

    with open(srt_path, "w", encoding="utf-8") as file:
        file.write(subtitle_to_srt(subtitle_data))

    return json_path, srt_path


class SubtitleCrawler:
    """下载视频全部或指定分 P 范围的字幕，同时生成 JSON 和 SRT。"""

    def __init__(self, session, page_range=None, language=None):
        self.session = session
        self.page_range = page_range
        self.language = language

    def _download_page(self, page, bvid, video_dir, cookie, mixin_key):
        """采集单个分 P 的所有匹配字幕，返回保存条数。"""
        current_page = page.get("page", 1)
        cid = page.get("cid")
        part = page.get("part", "")

        if not cid:
            log(f"跳过 P{current_page}：没有 cid")
            return 0

        subtitle_items = request_with_retry(
            get_player_subtitles,
            bvid,
            cid,
            cookie,
            mixin_key,
        )

        if self.language:
            filtered_items = []

            for item in subtitle_items:
                if item.get("lan") == self.language:
                    filtered_items.append(item)

            subtitle_items = filtered_items

        if not subtitle_items:
            log(f"P{current_page} 没有找到可下载字幕")
            return 0

        log(f"P{current_page} 找到 {len(subtitle_items)} 条字幕")
        downloaded = 0

        for subtitle_item in subtitle_items:
            subtitle_url = subtitle_item.get("subtitle_url")

            if not subtitle_url:
                log(f"跳过 {subtitle_item.get('lan')}：没有字幕地址")
                continue

            subtitle_data = request_with_retry(
                download_subtitle_json,
                subtitle_url,
                cookie,
            )
            json_path, srt_path = save_subtitle(
                video_dir,
                bvid,
                cid,
                current_page,
                part,
                subtitle_item,
                subtitle_data,
                structured_output=self.session.structured_output,
            )

            downloaded += 1
            log(f"已保存：{json_path.name}")
            log(f"已保存：{srt_path.name}")

        return downloaded

    def run(self):
        bvid = self.session.bvid
        pages = self.session.pages(self.page_range)
        video_dir = self.session.video_dir
        cookie = self.session.cookie
        mixin_key = self.session.mixin_key

        if len(pages) <= 1:
            downloaded = 0
            for page in pages:
                downloaded += self._download_page(
                    page,
                    bvid,
                    video_dir,
                    cookie,
                    mixin_key,
                )
        else:
            worker_count = min(SUBTITLE_PAGE_WORKERS, len(pages))

            def run_page(page):
                return self._download_page(
                    page,
                    bvid,
                    video_dir,
                    cookie,
                    mixin_key,
                )

            with ThreadPoolExecutor(max_workers=worker_count) as executor:
                downloaded = sum(executor.map(run_page, pages))

        log(f"下载完成，共保存 {downloaded} 条字幕")


def main():
    parser = argparse.ArgumentParser(description="下载 Bilibili 字幕")
    parser.add_argument(
        "bvid",
        nargs="?",
        default=DEFAULT_BVID,
        help="视频 BV 号，不填写时使用 DEFAULT_BVID",
    )
    parser.add_argument(
        "-p",
        dest="page_range",
        type=parse_page_range,
        metavar="START,END",
        default=None,
        help="只采集指定分 P 范围",
    )
    parser.add_argument(
        "--language",
        default=None,
        help="只采集指定语言，例如 zh-CN 或 ai-zh",
    )
    args = parser.parse_args()

    state = ensure_login()
    SubtitleCrawler(
        VideoSession(args.bvid, state),
        page_range=args.page_range,
        language=args.language,
    ).run()


if __name__ == "__main__":
    main()
