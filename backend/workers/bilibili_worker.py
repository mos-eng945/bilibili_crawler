"""在独立子进程中调用 bilibili 采集器，避免前后端同名模块冲突。"""

import argparse
from concurrent.futures import ThreadPoolExecutor
import json
import os
import re
import sys
import time
from pathlib import Path


ROOT_DIR = Path(__file__).resolve().parents[2]
BILIBILI_DIR = Path(
    os.environ.get("BILIBILI_CRAWLER_DIR") or ROOT_DIR / "crawler"
)
RESULT_PREFIX = "CRAWLER_RESULT="
BVID_PATTERN = re.compile(r"^BV[0-9A-Za-z]{10}$")
PART_NAMES = ("info", "comments", "danmaku", "subtitles")


def emit_result(result):
    """输出机器可解析的结果行，采集器日志仍保留在普通标准输出中。"""
    print(
        RESULT_PREFIX + json.dumps(result, ensure_ascii=False),
        flush=True,
    )


def updated_files(directory, pattern, started_ns):
    """返回本次采集开始后被写入的文件，避免读到同目录的历史结果。"""
    cutoff = started_ns - 1_000_000_000
    result = []
    for path in sorted(Path(directory).glob(pattern)):
        if not path.is_file():
            continue
        if path.stat().st_mtime_ns >= cutoff:
            result.append(str(path))
    return result


def build_parser():
    """创建采集子进程参数解析器。"""
    parser = argparse.ArgumentParser(description="单视频 B 站采集子进程")
    parser.add_argument("bvid", help="视频 BV 号")
    parser.add_argument(
        "parts",
        nargs="+",
        choices=PART_NAMES,
        help="需要采集的数据类别",
    )
    return parser


def main():
    """校验登录态并调用 bilibili 模块，最终输出 JSON 结果。"""
    args = build_parser().parse_args()
    bvid = args.bvid.strip()
    if not BVID_PATTERN.fullmatch(bvid):
        emit_result(
            {
                "ok": False,
                "error_code": "invalid_bvid",
                "error": f"BV 号格式错误：{bvid}",
            }
        )
        return 2

    if str(BILIBILI_DIR) not in sys.path:
        sys.path.insert(0, str(BILIBILI_DIR))

    try:
        from cookie_env import load_user_cookie_state
        from login import check_login_online, has_cookie
    except Exception as exc:
        emit_result(
            {
                "ok": False,
                "error_code": "crawler_import_failed",
                "error": f"无法加载 bilibili 登录模块：{type(exc).__name__}: {exc}",
            }
        )
        return 1

    login_started = time.perf_counter()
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
    login_elapsed = round(time.perf_counter() - login_started, 3)

    try:
        from crawler_comment import CommentCrawler
        from crawler_dm import DanmakuCrawler
        from crawler_info import VideoInfoCrawler
        from crawler_subtitle import SubtitleCrawler
        from session import VideoSession
    except Exception as exc:
        emit_result(
            {
                "ok": False,
                "error_code": "crawler_import_failed",
                "error": f"无法加载 bilibili 采集模块：{type(exc).__name__}: {exc}",
            }
        )
        return 1

    session = VideoSession(bvid, state)
    info_started = time.perf_counter()
    try:
        info_path = Path(VideoInfoCrawler(session).run())
    except Exception as exc:
        emit_result(
            {
                "ok": False,
                "error_code": "crawl_failed",
                "error": f"视频信息采集失败：{type(exc).__name__}: {exc}",
            }
        )
        return 1
    info_elapsed = round(time.perf_counter() - info_started, 3)

    def run_part(part):
        """采集单个内容类别并返回结果，供线程池并行执行。"""
        part_started = time.perf_counter()
        started_ns = time.time_ns()
        try:
            if part == "comments":
                path = Path(CommentCrawler(session).run())
                return (
                    part,
                    {
                        "paths": [str(path)],
                        "elapsed_seconds": round(
                            time.perf_counter() - part_started,
                            3,
                        ),
                    },
                    None,
                )
            if part == "danmaku":
                saved = DanmakuCrawler(session).run()
                paths = updated_files(session.video_dir, "danmaku_*.csv", started_ns)
                return (
                    part,
                    {
                        "paths": paths,
                        "saved": int(saved or 0),
                        "elapsed_seconds": round(
                            time.perf_counter() - part_started,
                            3,
                        ),
                    },
                    None,
                )
            if part == "subtitles":
                SubtitleCrawler(session).run()
                paths = updated_files(
                    session.video_dir,
                    f"subtitle_{bvid}_*.json",
                    started_ns,
                )
                return (
                    part,
                    {
                        "paths": paths,
                        "elapsed_seconds": round(
                            time.perf_counter() - part_started,
                            3,
                        ),
                    },
                    None,
                )
        except Exception as exc:
            return (
                part,
                None,
                {
                    "part": part,
                    "error": f"{type(exc).__name__}: {exc}",
                    "elapsed_seconds": round(
                        time.perf_counter() - part_started,
                        3,
                    ),
                },
            )
        return part, None, None

    parts_result = {
        "info": {
            "path": str(info_path),
            "elapsed_seconds": info_elapsed,
        }
    }
    errors = []
    content_parts = [
        part
        for part in dict.fromkeys(args.parts)
        if part != "info"
    ]
    if content_parts:
        with ThreadPoolExecutor(max_workers=min(3, len(content_parts))) as executor:
            futures = [executor.submit(run_part, part) for part in content_parts]
            for future in futures:
                part, part_result, error = future.result()
                if error:
                    errors.append(error)
                elif part_result is not None:
                    parts_result[part] = part_result

    emit_result(
        {
            "ok": True,
            "bvid": bvid,
            "video_dir": str(session.video_dir),
            "parts": parts_result,
            "errors": errors,
            "timings": {
                "login_seconds": login_elapsed,
                "info_seconds": info_elapsed,
                "content_seconds": {
                    part: data.get("elapsed_seconds")
                    for part, data in parts_result.items()
                    if part != "info"
                },
                "parallel_wall_seconds": round(
                    max(
                        [
                            float(data.get("elapsed_seconds") or 0)
                            for part, data in parts_result.items()
                            if part != "info"
                        ]
                        or [0.0]
                    ),
                    3,
                ),
            },
        }
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
