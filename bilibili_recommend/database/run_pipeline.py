"""Run the full data pipeline with data and logic fingerprint skipping."""

import hashlib
import json
import sys
from pathlib import Path


BASE_DIR = Path(__file__).resolve().parent
ANALYSIS_DIR = BASE_DIR.parent / "analysis"

sys.path.insert(0, str(BASE_DIR))
sys.path.insert(0, str(ANALYSIS_DIR))


from config import OUTPUT_DIR  # noqa: E402
from session import create_tables  # noqa: E402

import build_video_categories  # noqa: E402
import build_video_embeddings  # noqa: E402
import build_video_texts  # noqa: E402
import database_analysis  # noqa: E402
import import_video_files  # noqa: E402
import import_videos  # noqa: E402


STATE_FILE = BASE_DIR / ".pipeline_state.json"


def fingerprint_paths(paths):
    """根据文件列表的路径、大小和修改时间生成稳定指纹。"""
    digest = hashlib.sha256()
    for path in sorted(paths):
        if not path.exists() or not path.is_file():
            continue
        stat = path.stat()
        digest.update(str(path).encode("utf-8"))
        digest.update(str(stat.st_size).encode("utf-8"))
        digest.update(str(stat.st_mtime_ns).encode("utf-8"))
    return digest.hexdigest()


def collect_pipeline_files():
    """收集数据文件和影响计算的代码/配置文件。"""
    files = []
    if OUTPUT_DIR.exists():
        files.extend(OUTPUT_DIR.rglob("*"))

    root = BASE_DIR.parent
    logic_files = [
        root / "analysis" / "database_analysis.py",
        BASE_DIR / "import_videos.py",
        BASE_DIR / "import_video_files.py",
        BASE_DIR / "build_video_texts.py",
        BASE_DIR / "build_video_categories.py",
        BASE_DIR / "build_video_embeddings.py",
        root / "config" / "categories.yaml",
        root / "config" / "recommend.yaml",
        root / "models.py",
    ]
    files.extend(logic_files)
    return files


def load_previous_fingerprint():
    """读取上次成功运行保存的指纹。"""
    if not STATE_FILE.exists():
        return None
    try:
        return json.loads(STATE_FILE.read_text(encoding="utf-8")).get(
            "fingerprint"
        )
    except Exception:
        return None


def save_fingerprint(fingerprint):
    """保存本次成功运行的指纹。"""
    STATE_FILE.write_text(
        json.dumps({"fingerprint": fingerprint}, ensure_ascii=False, indent=2),
        encoding="utf-8",
    )


def main():
    """按顺序执行导入、分析、文本构建、向量化和分类数据流水线。"""
    create_tables()

    current_fingerprint = fingerprint_paths(collect_pipeline_files())
    if current_fingerprint == load_previous_fingerprint():
        print("数据和计算逻辑均未变化，跳过数据流水线。")
        return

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

    save_fingerprint(current_fingerprint)
    print("数据流水线执行完成。")


if __name__ == "__main__":
    main()

