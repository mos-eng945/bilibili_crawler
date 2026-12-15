"""作为后端和 bilibili 采集子进程之间的调用适配层。"""

import json
import os
import subprocess
import sys
import threading
import time
from pathlib import Path


REPO_DIR = Path(__file__).resolve().parents[1]
WORKER_SCRIPT = Path(__file__).resolve().with_name("bilibili_worker.py")
SEARCH_WORKER_SCRIPT = Path(__file__).resolve().with_name(
    "bilibili_search_worker.py"
)
UP_WORKER_SCRIPT = Path(__file__).resolve().with_name(
    "bilibili_up_worker.py"
)
BILIBILI_DIR = Path(
    os.environ.get("BILIBILI_CRAWLER_DIR")
    or REPO_DIR.parent / "bilibili"
)
RESULT_PREFIX = "CRAWLER_RESULT="
VALID_PARTS = {"info", "comments", "danmaku", "subtitles"}
_ACTIVE_PROCESSES = {}
_CANCEL_EVENTS = {}
_PROCESS_GUARD = threading.Lock()


class BilibiliCrawlError(RuntimeError):
    """表示采集进程失败或返回错误结果。"""

    def __init__(self, message, code="crawl_failed", details=None):
        super().__init__(message)
        self.code = code
        self.details = details or {}


class BilibiliLoginError(BilibiliCrawlError):
    """表示 bilibili 登录状态不可用，需要人工更新。"""


class BilibiliCrawlCancelled(BilibiliCrawlError):
    """表示采集被用户主动停止。"""


def video_cancel_key(bvid):
    """生成单个视频采集任务的取消键。"""
    return f"video:{bvid}"


def reset_cancel_token(key):
    """为一次新的采集或分析请求创建取消标记。"""
    with _PROCESS_GUARD:
        _CANCEL_EVENTS[key] = threading.Event()


def clear_cancel_token(key):
    """清理已结束任务的取消标记。"""
    with _PROCESS_GUARD:
        _CANCEL_EVENTS.pop(key, None)
        _ACTIVE_PROCESSES.pop(key, None)


def raise_if_cancelled(key):
    """发现当前任务已被停止时抛出取消异常。"""
    with _PROCESS_GUARD:
        event = _CANCEL_EVENTS.get(key)
    if event is not None and event.is_set():
        raise BilibiliCrawlCancelled("分析已停止", code="cancelled")


def cancel_worker(key):
    """停止指定采集任务对应的子进程。"""
    with _PROCESS_GUARD:
        event = _CANCEL_EVENTS.get(key)
        process = _ACTIVE_PROCESSES.get(key)
    if event is not None:
        event.set()
    if process is not None and process.poll() is None:
        try:
            process.terminate()
        except OSError:
            pass
    return bool(process is not None and process.poll() is None)


def cancel_video_crawl(bvid):
    """停止指定 BV 号正在执行的分析采集任务。"""
    return cancel_worker(video_cancel_key(bvid))


def _terminate_process(process):
    """强制结束采集子进程。"""
    if process.poll() is not None:
        return
    try:
        process.terminate()
        process.wait(timeout=2)
    except (OSError, subprocess.TimeoutExpired):
        try:
            process.kill()
            process.wait(timeout=2)
        except (OSError, subprocess.TimeoutExpired):
            pass


def parse_worker_output(stdout):
    """从采集日志中提取 worker 输出的最后一条 JSON 结果。"""
    text = stdout or ""
    marker_index = text.rfind(RESULT_PREFIX)
    if marker_index < 0:
        return None
    payload = text[marker_index + len(RESULT_PREFIX):].strip()
    try:
        return json.loads(payload)
    except json.JSONDecodeError as exc:
        raise BilibiliCrawlError(
            f"采集子进程返回了无法解析的结果：{exc}"
        ) from exc


def get_timeout():
    """读取采集或搜索子进程超时时间，默认 300 秒。"""
    timeout_value = os.environ.get("BILIBILI_CRAWL_TIMEOUT", "300")
    try:
        return float(timeout_value)
    except ValueError:
        return 300.0


def run_worker(script_path, arguments, action_label, cancel_key=None):
    """运行 bilibili 子进程并返回其 JSON 结果。"""
    if not BILIBILI_DIR.is_dir():
        raise BilibiliCrawlError(
            f"找不到 bilibili 采集目录：{BILIBILI_DIR}",
            code="crawler_missing",
        )

    timeout = get_timeout()
    env = os.environ.copy()
    env["PYTHONUTF8"] = "1"
    env["PYTHONIOENCODING"] = "utf-8"
    env["BILIBILI_CRAWLER_DIR"] = str(BILIBILI_DIR)
    command = [
        sys.executable,
        str(script_path),
        *arguments,
    ]

    cancel_event = None
    if cancel_key:
        with _PROCESS_GUARD:
            cancel_event = _CANCEL_EVENTS.setdefault(
                cancel_key,
                threading.Event(),
            )

    try:
        process = subprocess.Popen(
            command,
            cwd=str(BILIBILI_DIR),
            env=env,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
            encoding="utf-8",
            errors="replace",
        )
    except OSError as exc:
        raise BilibiliCrawlError(
            f"无法启动采集进程：{exc}",
            code="crawler_start_failed",
        ) from exc

    if cancel_key:
        with _PROCESS_GUARD:
            _ACTIVE_PROCESSES[cancel_key] = process

    deadline = time.monotonic() + timeout
    stdout = ""
    stderr = ""
    try:
        while True:
            if cancel_event is not None and cancel_event.is_set():
                _terminate_process(process)
                raise BilibiliCrawlCancelled("分析已停止", code="cancelled")
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                _terminate_process(process)
                raise BilibiliCrawlError(
                    f"{action_label}超时（{timeout:g} 秒）",
                    code="crawl_timeout",
                )
            try:
                stdout, stderr = process.communicate(
                    timeout=min(0.2, remaining)
                )
                break
            except subprocess.TimeoutExpired:
                continue
    finally:
        if cancel_key:
            with _PROCESS_GUARD:
                if _ACTIVE_PROCESSES.get(cancel_key) is process:
                    _ACTIVE_PROCESSES.pop(cancel_key, None)

    if cancel_event is not None and cancel_event.is_set():
        raise BilibiliCrawlCancelled("分析已停止", code="cancelled")

    result = parse_worker_output(stdout)
    if result is None:
        stderr_text = (stderr or "").strip()
        stdout_text = (stdout or "").strip()
        detail = stderr_text or stdout_text or f"{action_label}进程没有返回结果"
        raise BilibiliCrawlError(
            f"{action_label}进程执行失败：{detail[-1500:]}",
            code="crawl_process_failed",
            details={"returncode": process.returncode},
        )
    return result


def raise_for_worker_error(result, default_message):
    """把子进程返回的业务错误转换为对应异常。"""
    if result.get("ok"):
        return
    message = result.get("error") or default_message
    code = result.get("error_code") or "crawl_failed"
    if code == "bilibili_login_invalid":
        raise BilibiliLoginError(message, code=code, details=result)
    raise BilibiliCrawlError(message, code=code, details=result)


def crawl_video(bvid, parts):
    """在独立子进程中采集单个视频的指定数据类别。"""
    requested = tuple(dict.fromkeys(parts))
    invalid = [part for part in requested if part not in VALID_PARTS]
    if invalid:
        raise ValueError(f"不支持的采集类型：{', '.join(invalid)}")

    result = run_worker(
        WORKER_SCRIPT,
        [bvid, *requested],
        f"视频 {bvid} 采集",
        cancel_key=video_cancel_key(bvid),
    )
    raise_for_worker_error(result, "视频采集失败")
    return result


def search_bilibili_videos(keyword, page=1, page_size=20):
    """调用 bilibili 关键词搜索接口并返回标准化结果。"""
    search_keyword = (keyword or "").strip()
    if not search_keyword:
        raise ValueError("搜索关键词不能为空")
    if page < 1 or not 1 <= page_size <= 50:
        raise ValueError("页码必须大于 0，每页数量必须在 1 到 50 之间")

    result = run_worker(
        SEARCH_WORKER_SCRIPT,
        [
            "--keyword",
            search_keyword,
            "--page",
            str(page),
            "--page-size",
            str(page_size),
        ],
        f"关键词搜索 {search_keyword}",
    )
    raise_for_worker_error(result, "B 站关键词搜索失败")
    return result


def fetch_all_bilibili_search_videos(keyword):
    """在单个子进程中抓取关键词的全部 B 站视频搜索结果。"""
    search_keyword = (keyword or "").strip()
    if not search_keyword:
        raise ValueError("搜索关键词不能为空")

    result = run_worker(
        SEARCH_WORKER_SCRIPT,
        [
            "--keyword",
            search_keyword,
            "--page-size",
            "50",
            "--all-pages",
        ],
        f"关键词全量搜索 {search_keyword}",
    )
    raise_for_worker_error(result, "B 站关键词搜索失败")
    return result


def fetch_up_videos(mid):
    """调用 UP 主视频采集子进程，返回该 UP 主的公开视频数据。"""
    try:
        mid_value = int(mid)
    except (TypeError, ValueError) as exc:
        raise ValueError("UP 主 MID 必须是数字") from exc
    if mid_value <= 0:
        raise ValueError("UP 主 MID 必须大于 0")

    result = run_worker(
        UP_WORKER_SCRIPT,
        ["--mid", str(mid_value)],
        f"UP 主 {mid_value} 视频采集",
    )
    raise_for_worker_error(result, "B 站 UP 主视频采集失败")
    return result
