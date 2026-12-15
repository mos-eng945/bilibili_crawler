"""One-command backend startup.

视频数据改为在接口按需采集并入库，启动时不再全量扫描爬虫输出。
"""

from pathlib import Path

import uvicorn


ROOT_DIR = Path(__file__).resolve().parent


def main():
    """启动 FastAPI 后端，不执行全量数据导入或分析。"""
    print("正在启动后端...")
    uvicorn.run(
        "auth.main:app",
        host="127.0.0.1",
        port=8000,
        reload=True,
    )


if __name__ == "__main__":
    main()
