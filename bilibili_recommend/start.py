"""One-command backend startup with automatic data pipeline refresh."""

import subprocess
import sys
from pathlib import Path

import uvicorn


ROOT_DIR = Path(__file__).resolve().parent


def main():
    """先更新数据，再启动 FastAPI 后端。"""
    print("正在更新数据流水线...")
    result = subprocess.run(
        [sys.executable, "-m", "database.run_pipeline"],
        cwd=ROOT_DIR,
    )
    if result.returncode != 0:
        print(f"数据流水线执行失败，继续使用已有数据：退出码 {result.returncode}")

    print("正在启动后端...")
    uvicorn.run(
        "auth.main:app",
        host="127.0.0.1",
        port=8000,
        reload=True,
    )


if __name__ == "__main__":
    main()
