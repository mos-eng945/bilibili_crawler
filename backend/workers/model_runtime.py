"""共享的句子向量模型运行时缓存。"""

import os


_MODEL_CACHE = {}


def load_sentence_model(model_name):
    """优先离线加载本地模型；未缓存时才尝试在线下载一次。"""
    if model_name in _MODEL_CACHE:
        return _MODEL_CACHE[model_name]
    try:
        from sentence_transformers import SentenceTransformer
    except Exception as exc:
        print(f"向量模型依赖加载失败，回退到 TF-IDF：{exc}")
        return None

    model = None
    try:
        model = SentenceTransformer(
            model_name,
            device="cpu",
            local_files_only=True,
        )
    except Exception:
        os.environ.setdefault("HF_HUB_ETAG_TIMEOUT", "10")
        os.environ.setdefault("HF_HUB_DOWNLOAD_TIMEOUT", "120")
        try:
            model = SentenceTransformer(model_name, device="cpu")
        except Exception as exc:
            print(f"向量模型加载失败，回退到 TF-IDF：{exc}")
            return None

    _MODEL_CACHE[model_name] = model
    return model
