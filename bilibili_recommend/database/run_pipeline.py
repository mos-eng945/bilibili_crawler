"""Run the full data pipeline: import -> analyze -> build texts -> embed -> classify."""

import sys
from pathlib import Path


BASE_DIR = Path(__file__).resolve().parent
ANALYSIS_DIR = BASE_DIR.parent / "analysis"

sys.path.insert(0, str(BASE_DIR))
sys.path.insert(0, str(ANALYSIS_DIR))


from config import OUTPUT_DIR  # noqa: E402
from db import ensure_database  # noqa: E402

import build_video_categories  # noqa: E402
import build_video_embeddings  # noqa: E402
import build_video_texts  # noqa: E402
import database_analysis  # noqa: E402
import import_video_files  # noqa: E402
import import_videos  # noqa: E402


def main():
    """按顺序执行导入、分析、文本构建、向量化和分类数据流水线。"""
    ensure_database()

    print("[1/5] 导入爬虫数据")
    import_videos.import_all(OUTPUT_DIR)
    import_video_files.import_all(OUTPUT_DIR)

    print("[2/5] 全库文本分析")
    database_analysis.main()

    print("[3/5] 构建视频文本")
    build_video_texts.main()

    print("[4/5] 生成视频语义向量")
    build_video_embeddings.main()

    print("[5/5] 视频分类")
    build_video_categories.main()

    print("数据流水线执行完成。")


if __name__ == "__main__":
    main()

