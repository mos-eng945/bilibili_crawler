"""Build semantic embeddings for videos and store them with SQLModel."""

from pathlib import Path
import sys

import yaml
from sqlmodel import select

from models import VideoEmbedding, VideoText
from session import get_session
REPO_DIR = Path(__file__).resolve().parents[1]
if str(REPO_DIR) not in sys.path:
    sys.path.append(str(REPO_DIR))
from model_runtime import load_sentence_model


RECOMMEND_CONFIG_FILE = Path(__file__).resolve().parents[1] / "config" / "recommend.yaml"


def load_model_name():
    """从 recommend.yaml 读取向量模型名称。"""
    if not RECOMMEND_CONFIG_FILE.exists():
        return "BAAI/bge-small-zh-v1.5"
    data = yaml.safe_load(RECOMMEND_CONFIG_FILE.read_text(encoding="utf-8")) or {}
    similarity = data.get("similarity", {})
    return similarity.get("model_name", "BAAI/bge-small-zh-v1.5")


def load_embedding_model(model_name):
    """加载 sentence-transformers 模型；无法加载时返回 None。"""
    return load_sentence_model(model_name)


def build_bvid(bvid, session, model=None, model_name=None):
    """为单个视频的 video_text 生成向量，返回 VideoEmbedding 或 None。"""
    if model_name is None:
        model_name = load_model_name()
    if model is None:
        model = load_embedding_model(model_name)
    if model is None:
        return None

    row = session.get(VideoText, bvid)
    if not row:
        return None

    embedding = model.encode(
        [row.video_text or ""],
        normalize_embeddings=True,
        convert_to_numpy=True,
        show_progress_bar=False,
    )[0]
    vector = embedding.astype("float32")
    item = session.get(VideoEmbedding, bvid)
    if not item:
        item = VideoEmbedding()
        session.add(item)
    item.bvid = bvid
    item.embedding = vector.tobytes()
    item.dimension = int(vector.shape[0])
    return item


def main():
    """兼容手动脚本入口：逐个视频生成并保存归一化向量。"""
    model_name = load_model_name()
    model = load_embedding_model(model_name)
    if model is None:
        return
    session = get_session()
    try:
        rows = session.exec(select(VideoText)).all()
        for row in rows:
            build_bvid(row.bvid, session, model=model, model_name=model_name)
        session.commit()
    finally:
        session.close()

    print(f"video_embeddings 已生成 {len(rows)} 条")


if __name__ == "__main__":
    main()
