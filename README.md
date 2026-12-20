# Bilibili Crawler

本仓库包含 Bilibili 数据采集工具、Fastify 推荐后端与 Web 前端。

## 目录结构

| 目录 | 作用 |
| --- | --- |
| `crawler/` | Python 命令行与 Qt 图形界面采集工具 |
| `backend/` | Fastify + Prisma 推荐后端与纯计算 Python NLP 桥接 |
| `frontend/` | Vue 3 + Vite Web 前端 |

## Python 采集工具

```powershell
cd crawler
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -e ".[gui]"
```

详细说明见 [`crawler/README.md`](crawler/README.md)。

## 推荐后端

需要 Node.js 22.18+ 或 24.12+，并使用已安装 `backend/requirements.txt`
依赖的 Python 环境：

```powershell
cd backend
npm ci
npm run prisma:generate
npm start
```

数据库连接与 Python 路径均在 `backend/.env` 中配置（模板见
`backend/.env.example`），例如：

```text
PYTHON_EXECUTABLE=D:\miniconda3\envs\playwright_env\python.exe
```

如需同步表结构到 MySQL，可执行 `npm run prisma:push`。开发模式可使用
`npm run dev`，后端默认监听 `http://127.0.0.1:8000`。

## Web 前端

需要 Node.js 22.18+ 或 24.12+：

```powershell
cd frontend
npm ci
npm run dev
```

详细说明见 [`frontend/README.md`](frontend/README.md)。
