"""Build semantic embeddings for videos and store them in MySQL."""

import sys
from pathlib import Path

import pymysql
import yaml


BASE_DIR = Path(__file__).resolve().parent
sys.path.insert(0, str(BASE_DIR))

from config import MYSQL_CONFIG  # noqa: E402


RECOMMEND_CONFIG_FILE = BASE_DIR.parent / "config" / "recommend.yaml"


VIDEO_EMBEDDINGS_DDL = """
CREATE TABLE IF NOT EXISTS video_embeddings (
    bvid       VARCHAR(32) PRIMARY KEY,
    embedding  BLOB NOT NULL,
    dimension  INT NOT NULL DEFAULT 0,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
"""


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

    connection = pymysql.connect(**MYSQL_CONFIG)
    try:
        with connection.cursor() as cursor:
            cursor.execute(VIDEO_EMBEDDINGS_DDL)
            cursor.execute("SELECT bvid, video_text FROM video_texts")
            rows = cursor.fetchall()

        texts = [text or "" for _, text in rows]
        embeddings = model.encode(
            texts,
            normalize_embeddings=True,
            convert_to_numpy=True,
            show_progress_bar=False,
        )
        if embeddings.ndim == 1:
            embeddings = embeddings.reshape(1, -1)

        with connection.cursor() as cursor:
            cursor.execute("TRUNCATE TABLE video_embeddings")
            for (bvid, _), embedding in zip(rows, embeddings):
                vector = embedding.astype("float32")
                cursor.execute(
                    """
                    INSERT INTO video_embeddings (bvid, embedding, dimension)
                    VALUES (%s, %s, %s)
                    """,
                    (bvid, vector.tobytes(), int(vector.shape[0])),
                )
        connection.commit()
    finally:
        connection.close()

    print(f"video_embeddings 已生成 {len(rows)} 条")


if __name__ == "__main__":
    main()
