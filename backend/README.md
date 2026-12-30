# B 站学习视频推荐系统后端

本项目使用纯 JavaScript（Node.js + Fastify + Prisma + MySQL）实现 B 站学习视频数据采集、文本与情感分析、评论质量评估以及学习视频推荐。

## 项目文档

详细设计文档按编号放在 `docs/` 目录中，包括项目概述、功能需求、数据需求、
分析需求、接口设计、评分计算、数据库字段说明等。

## 核心模块

- `src/crawler/`：纯 JS Bilibili 采集模块，基于 Node 原生 `fetch`、`crypto` 与内置 Protobuf 解码器实现：
  - `bilibiliApi.js`：WBI 签名、Cookie 在线校验、自适应限速与 B 站 Web API 封装
  - `dmProto.js`：弹幕分段 Protobuf（`DmSegMobileReply` / `DanmakuElem`）纯 JS 解码
  - `videoCrawler.js`：单视频基础信息、一级评论、弹幕、字幕并发采集（内存直传入库，无临时文件）
  - `searchCrawler.js`：关键词并发分页搜索与风控冷却门控
  - `upCrawler.js`：UP 主全部公开视频并发采集
- `src/services/nlpService.js`：纯 JS NLP 分析与匹配度计算，基于 Node 内置 `Intl.Segmenter` 分词、弹幕情感词典与 TF-IDF 余弦相似度。
- `src/services/crawlTaskControl.js`：基于 `AbortController` 的任务取消控制。
- `src/services/bilibiliQrService.js`：B 站官方 Web 端二维码扫码登录与 Cookie 加密存储。

## 本地运行

仅需 Node.js 22.18+ 或 24.12+ 与 MySQL（无 Python 依赖）：

```powershell
cd backend
npm install
npm run prisma:generate
```

如需将表结构同步到 MySQL（需在 `backend/.env` 中配置数据库连接，模板见 `backend/.env.example`）：

```powershell
npm run prisma:push
```

启动 Fastify 后端（默认监听 `http://127.0.0.1:8000`）：

```powershell
npm start
```

开发模式支持热重启：

```powershell
npm run dev
```

运行单元测试与集成测试：

```powershell
npm test
```

## 评分与推荐逻辑

- 推荐页“热度”直接使用 B 站搜索接口返回的播放量、点赞量、评论量、收藏数和弹幕数加权计算（权重依次为 `35%`、`20%`、`10%`、`20%`、`15%`）。
- 单视频分析页综合评分公式为 `0.4 * 基础热度 + 0.3 * 弹幕情感 + 0.3 * 评论质量`。
- 传入 `query` 时使用 TF-IDF 余弦相似度计算 `relevance_score`（0 到 1）。
