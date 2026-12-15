"""FastAPI auth backend backed by SQLModel."""

import sys
from datetime import datetime, timedelta
from pathlib import Path

from fastapi import Depends, FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlmodel import Session, select

sys.path.insert(0, str(Path(__file__).resolve().parent))

import database
import recommend
import security
from config import DEFAULT_AVATAR
from models import LoginAttempt, SearchHistory, User
from schemas import LoginRequest, ProfileUpdate, RegisterRequest, UserOut


app = FastAPI(title="Bilibili Learning Auth")
app.include_router(recommend.router)
bearer_scheme = HTTPBearer(auto_error=False)


app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


def get_db():
    """提供一个 SQLModel Session，请求结束后自动关闭。"""
    session = database.get_session()
    try:
        yield session
    finally:
        session.close()


def get_current_user(
    credentials: HTTPAuthorizationCredentials = Depends(bearer_scheme),
    session: Session = Depends(get_db),
):
    """从 Bearer Token 中解析当前登录用户，未认证时返回 401。"""
    if not credentials or not credentials.credentials:
        raise HTTPException(status_code=401, detail="未登录")

    try:
        payload = security.decode_access_token(credentials.credentials)
    except Exception as exc:
        raise HTTPException(status_code=401, detail="登录已过期") from exc

    username = payload.get("sub")
    if not username:
        raise HTTPException(status_code=401, detail="登录已过期")

    user = session.exec(
        select(User).where(User.username == username)
    ).first()
    if not user:
        raise HTTPException(status_code=401, detail="用户不存在")

    return {
        "id": user.id,
        "username": user.username,
        "avatar": user.avatar,
        "created_at": user.created_at,
    }


def lock_seconds(fail_count):
    """根据连续登录失败次数计算账号锁定秒数。"""
    if fail_count < 5:
        return 0
    exponent = (fail_count - 5) // 2
    return min(30 * (2**exponent), 1800)


@app.on_event("startup")
def on_startup():
    """应用启动时创建 SQLModel 数据表。"""
    database.ensure_tables()


@app.get("/api/health")
def health():
    """健康检查接口。"""
    return {"status": "ok"}


@app.post(
    "/api/auth/register",
    status_code=201,
    summary="注册账号",
)
def register(
    payload: RegisterRequest,
    session: Session = Depends(get_db),
):
    """注册新用户：检查用户名唯一，保存密码哈希，并签发 JWT。"""
    existing = session.exec(
        select(User).where(User.username == payload.username)
    ).first()
    if existing:
        raise HTTPException(status_code=409, detail="用户名已存在")

    user = User(
        username=payload.username,
        password_hash=security.hash_password(payload.password),
        avatar=DEFAULT_AVATAR,
    )
    session.add(user)
    session.commit()
    session.refresh(user)

    token = security.create_access_token(payload.username)
    return {
        "message": "注册成功",
        "token": token,
        "user": {
            "username": payload.username,
            "avatar": DEFAULT_AVATAR,
        },
    }


@app.post("/api/auth/login", summary="登录账号")
def login(
    payload: LoginRequest,
    session: Session = Depends(get_db),
):
    """登录用户，并处理失败次数统计和账号锁定。"""
    now = datetime.now()
    attempt = session.get(LoginAttempt, payload.username)
    fail_count = attempt.fail_count if attempt else 0
    locked_until = attempt.locked_until if attempt else None

    if locked_until and locked_until > now:
        raise HTTPException(status_code=429, detail="尝试次数过多，请稍后再试")

    user = session.exec(
        select(User).where(User.username == payload.username)
    ).first()
    password_ok = bool(
        user and security.verify_password(payload.password, user.password_hash)
    )

    if not password_ok:
        fail_count += 1
        duration = lock_seconds(fail_count)
        locked_until = now + timedelta(seconds=duration) if duration else None
        if attempt:
            attempt.fail_count = fail_count
            attempt.locked_until = locked_until
        else:
            session.add(
                LoginAttempt(
                    username=payload.username,
                    fail_count=fail_count,
                    locked_until=locked_until,
                )
            )
        session.commit()
        if locked_until:
            raise HTTPException(status_code=429, detail="尝试次数过多，请稍后再试")
        raise HTTPException(status_code=400, detail="用户名或密码错误")

    if attempt:
        attempt.fail_count = 0
        attempt.locked_until = None
    else:
        session.add(
            LoginAttempt(
                username=payload.username,
                fail_count=0,
                locked_until=None,
            )
        )
    session.commit()

    token = security.create_access_token(user.username)
    return {
        "message": "登录成功",
        "token": token,
        "user": {
            "username": user.username,
            "avatar": user.avatar,
        },
    }


@app.post("/api/auth/logout", summary="退出登录")
def logout():
    """退出登录。JWT 无状态，实际由前端删除 Token。"""
    return {"message": "已退出登录"}


@app.get("/api/user/profile", response_model=UserOut, summary="获取当前用户资料")
def get_profile(user=Depends(get_current_user)):
    """返回当前登录用户的基本资料。"""
    created_at = user["created_at"]
    if hasattr(created_at, "strftime"):
        created_at = created_at.strftime("%Y-%m-%d %H:%M:%S")
    return {
        "username": user["username"],
        "avatar": user["avatar"],
        "created_at": str(created_at),
    }


@app.put("/api/user/profile", response_model=UserOut, summary="更新当前用户资料")
def update_profile(
    payload: ProfileUpdate,
    user=Depends(get_current_user),
    session: Session = Depends(get_db),
):
    """更新当前用户头像。"""
    db_user = session.exec(
        select(User).where(User.username == user["username"])
    ).first()
    if not db_user:
        raise HTTPException(status_code=401, detail="用户不存在")

    db_user.avatar = payload.avatar
    session.add(db_user)
    session.commit()
    session.refresh(db_user)

    created_at = db_user.created_at
    if hasattr(created_at, "strftime"):
        created_at = created_at.strftime("%Y-%m-%d %H:%M:%S")
    return {
        "username": db_user.username,
        "avatar": db_user.avatar,
        "created_at": str(created_at),
    }


@app.get(
    "/api/user/search_history",
    summary="获取搜索历史",
    description="返回当前用户最近 100 条搜索历史。",
)
def get_search_history(
    user=Depends(get_current_user),
    session: Session = Depends(get_db),
):
    """查询当前用户最近的搜索历史。"""
    rows = session.exec(
        select(SearchHistory)
        .where(SearchHistory.user_id == user["id"])
        .order_by(SearchHistory.id.desc())
        .limit(100)
    ).all()

    history = []
    for row in rows:
        created_at = row.created_at
        if hasattr(created_at, "strftime"):
            created_at = created_at.strftime("%Y-%m-%d %H:%M:%S")
        history.append(
            {
                "keyword": row.keyword,
                "category_id": row.category_id,
                "created_at": str(created_at),
            }
        )
    return {"history": history}


@app.delete(
    "/api/user/search_history",
    summary="清空搜索历史",
)
def clear_search_history(
    user=Depends(get_current_user),
    session: Session = Depends(get_db),
):
    """清空当前用户的搜索历史。"""
    rows = session.exec(
        select(SearchHistory).where(SearchHistory.user_id == user["id"])
    ).all()
    for row in rows:
        session.delete(row)
    session.commit()
    return {"message": "已清空搜索历史"}
