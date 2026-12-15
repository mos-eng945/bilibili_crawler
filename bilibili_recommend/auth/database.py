"""SQLModel database helpers for the auth backend."""

import sys
from pathlib import Path

from sqlmodel import SQLModel, Session, create_engine
from urllib.parse import quote_plus

from config import MYSQL_CONFIG


sys.path.insert(0, str(Path(__file__).resolve().parents[1]))


DATABASE_URL = (
    f"mysql+pymysql://{quote_plus(MYSQL_CONFIG['user'])}:"
    f"{quote_plus(MYSQL_CONFIG['password'])}"
    f"@{MYSQL_CONFIG['host']}:{MYSQL_CONFIG['port']}/{MYSQL_CONFIG['database']}"
    f"?charset={MYSQL_CONFIG['charset']}"
)


engine = create_engine(DATABASE_URL, pool_pre_ping=True)


def get_session():
    """创建并返回一个 SQLModel Session。"""
    return Session(engine)


def ensure_tables():
    """确保项目使用的 SQLModel 数据表都存在。"""
    import models  # noqa: F401

    SQLModel.metadata.create_all(engine)

