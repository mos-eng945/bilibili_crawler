"""Build semantic embeddings for videos and store them with SQLModel."""

from pathlib import Path

import yaml
from sqlmodel import select

from models import VideoEmbedding, VideoText
from session import get_session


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
    try:
        from sentence_transformers import SentenceTransformer

        return SentenceTransformer(model_name, device="cpu")
    except Exception as exc:
        print(f"向量模型加载失败，跳过视频向量生成：{exc}")
        return None


def main():
    """为 video_texts 中的每条视频生成并保存归一化向量。"""
    model_name = load_model_name()
    model = load_embedding_model(model_name)
    if model is None:
        return

    session = get_session()
    try:
        rows = session.exec(select(VideoText)).all()
        texts = [row.video_text or "" for row in rows]
        embeddings = model.encode(
            texts,
            normalize_embeddings=True,
            convert_to_numpy=True,
            show_progress_bar=False,
        )
        if embeddings.ndim == 1:
            embeddings = embeddings.reshape(1, -1)

        for row, embedding in zip(rows, embeddings):
            vector = embedding.astype("float32")
            item = session.get(VideoEmbedding, row.bvid)
            if not item:
                item = VideoEmbedding()
                session.add(item)
            item.bvid = row.bvid
            item.embedding = vector.tobytes()
            item.dimension = int(vector.shape[0])
        session.commit()
    finally:
        session.close()

    print(f"video_embeddings 已生成 {len(rows)} 条")


if __name__ == "__main__":
    main()
