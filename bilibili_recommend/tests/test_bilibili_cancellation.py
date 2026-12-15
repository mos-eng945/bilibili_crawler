"""验证停止分析接口能够真正终止正在运行的采集子进程。"""

import sys
import tempfile
import threading
import time
import unittest
from pathlib import Path


AUTH_DIR = Path(__file__).resolve().parents[1] / "auth"
if str(AUTH_DIR) not in sys.path:
    sys.path.insert(0, str(AUTH_DIR))

from bilibili_crawler import (  # noqa: E402
    BilibiliCrawlCancelled,
    cancel_worker,
    reset_cancel_token,
    run_worker,
)


class BilibiliCancellationTests(unittest.TestCase):
    """使用真实子进程模拟卡住的采集任务并停止它。"""

    def test_cancel_worker_terminates_running_child_process(self):
        with tempfile.TemporaryDirectory() as temp_dir:
            script = Path(temp_dir) / "slow_worker.py"
            script.write_text(
                "import time\nprint('started', flush=True)\ntime.sleep(30)\n",
                encoding="utf-8",
            )
            key = "video:BV1cancel00001"
            reset_cancel_token(key)
            captured = {}

            def run_slow_worker():
                try:
                    run_worker(
                        script,
                        [],
                        "取消测试",
                        cancel_key=key,
                    )
                except Exception as exc:
                    captured["error"] = exc

            thread = threading.Thread(target=run_slow_worker)
            thread.start()
            time.sleep(0.6)
            started = time.perf_counter()
            stopped = cancel_worker(key)
            thread.join(timeout=5)

            self.assertTrue(stopped)
            self.assertFalse(thread.is_alive())
            self.assertLess(time.perf_counter() - started, 3)
            self.assertIsInstance(captured.get("error"), BilibiliCrawlCancelled)


if __name__ == "__main__":
    unittest.main()
