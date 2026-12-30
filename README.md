# Bilibili Crawler

本仓库包含纯 JavaScript 实现的 Fastify 后端（内置 Bilibili 数据采集与 NLP 分析）与 Vue 3 Web 前端。

## 目录结构

| 目录 | 作用 |
| --- | --- |
| `backend/` | Fastify + Prisma 后端，内置纯 JS Bilibili 采集模块（`src/crawler/`）与 NLP 分析服务（`src/services/nlpService.js`） |
| `frontend/` | Vue 3 + Vite Web 前端 |

## 文档导航

| 文档 | 内容 |
| --- | --- |
| [`backend/README.md`](backend/README.md) | 后端运行方式、采集能力、评分与推荐逻辑概览 |
| [`backend/docs/`](backend/docs/) | 系统级设计文档（`01-项目概述` 至 `16-数据库表字段说明`，含需求、页面、接口、登录、评分与数据库字段） |
| [`backend/docs/17-AI使用规范.md`](backend/docs/17-AI使用规范.md) | AI 开发规范、修改边界、验证要求与 Git 约定 |
| [`frontend/README.md`](frontend/README.md) | Web 前端结构、路由与开发说明 |
| [`AGENTS.md`](AGENTS.md) | 仓库协作规范与开发约束 |

## 推荐后端

仅需 Node.js 22.18+ 或 24.12+（无 Python 依赖）：

```powershell
cd backend
npm ci
npm run prisma:generate
npm start
```

数据库连接与鉴权密钥在 `backend/.env` 中配置（模板见 `backend/.env.example`）。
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
