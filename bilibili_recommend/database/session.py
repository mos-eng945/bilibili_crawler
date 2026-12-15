"""Shared SQLModel session helpers for data pipeline scripts."""

import sys
from pathlib import Path
from urllib.parse import quote_plus

from sqlmodel import Session, SQLModel, create_engine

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


def create_tables():
    """确保所有 SQLModel 数据表存在。"""
    import models  # noqa: F401

    SQLModel.metadata.create_all(engine)
