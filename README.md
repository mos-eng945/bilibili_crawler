# Bilibili Crawler

本仓库包含 Bilibili 数据采集工具、Fastify 推荐后端与 Web 前端。

## 目录结构

| 目录 | 作用 |
| --- | --- |
| `crawler/` | Python 命令行与 Qt 图形界面采集工具 |
| `backend/` | Fastify + Prisma 推荐后端与纯计算 Python NLP 桥接 |
| `frontend/` | Vue 3 + Vite Web 前端 |

## 文档导航

| 文档 | 内容 |
| --- | --- |
| [`crawler/README.md`](crawler/README.md) | 采集工具安装、快速上手、常用命令与数据目录配置 |
| [`crawler/intro.md`](crawler/intro.md) | 采集工具完整说明（接口总览、WBI 签名、字段定义、并发与限速、输出结构） |
| [`backend/README.md`](backend/README.md) | 后端运行方式、评分与推荐逻辑概览 |
| [`backend/docs/`](backend/docs/) | 系统级设计文档（`01-项目概述` 至 `16-数据库表字段说明`，含需求、页面、接口、登录、评分与数据库字段） |
| [`frontend/README.md`](frontend/README.md) | Web 前端结构、路由与开发说明 |
| [`AGENTS.md`](AGENTS.md) | 仓库协作规范与开发约束 |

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
