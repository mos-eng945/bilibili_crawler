# Bilibili Crawler

本仓库包含 Bilibili 数据采集工具的 Python 后端与 Web 前端。

## 目录结构

| 目录 | 作用 |
| --- | --- |
| `bilibili/` | Python 命令行与 Qt 图形界面采集工具 |
| `bilibili_recommend/` | Fastify 推荐后端与单视频 Python 分析桥接 |
| `crawler_web/` | Vue 3 + Vite Web 前端 |

## Python 采集工具

```powershell
cd bilibili
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -e ".[gui]"
```

详细说明见 [`bilibili/README.md`](bilibili/README.md)。

## 推荐后端

需要 Node.js 22.18+ 或 24.12+，并使用已安装 `bilibili_recommend/requirements.txt`
依赖的 Python 环境：

```powershell
cd bilibili_recommend
npm ci
npm start
```

Python 路径可在 `bilibili_recommend/database/.env` 中通过
`PYTHON_EXECUTABLE` 指定，例如：

```text
PYTHON_EXECUTABLE=C:\Anaconda\envs\aaaa\python.exe
```

开发模式可使用 `npm run dev`，后端默认监听 `http://127.0.0.1:8000`。

## Web 前端

需要 Node.js 22.18+ 或 24.12+：

```powershell
cd crawler_web
npm ci
npm run dev
```

详细说明见 [`crawler_web/README.md`](crawler_web/README.md)。
