# 数据库目录说明

本目录用于保存 MySQL 表结构参考、连接配置和 Python 数据维护脚本。

## 当前运行方式

Fastify 后端启动时会在 `src/db.js` 中自动创建、迁移并校验运行所需的数据表，
不需要手工先执行导入脚本。数据库连接参数从 `database/.env` 读取，示例字段见
`.env.example`。

项目当前采用单视频按需采集与分析流程，不再依赖全量导入或全量分析作为启动前提。
`import_all.py`、`run_pipeline.py` 和 `schema.sql` 仅用于手工维护、参考或重建
历史数据，不会由后端启动脚本自动执行。

## 目录内容

- `schema.sql`：手工建表参考脚本。
- `.env.example`：数据库和 Python 可执行文件配置示例。
- `config.py`、`session.py`：Python 维护脚本使用的连接配置和会话工具。
- `import_all.py`、`import_videos.py`、`import_video_files.py`：历史 CSV/JSON
  数据导入脚本。
- `build_video_texts.py`、`build_video_embeddings.py`、
  `build_video_categories.py`：视频文本、语义向量和分类预处理脚本。
- `run_pipeline.py`：将导入、分析、文本、向量和分类串起来的历史维护流程。

## 手工执行建表脚本

如果 `mysql` 命令不在 PATH 中，可以使用完整路径：

```powershell
Get-Content schema.sql | & 'C:\Program Files\MySQL\MySQL Server 8.0\bin\mysql.exe' -u root -p
```

安装 Python 依赖：

```powershell
python -m pip install -r ..\requirements.txt
```

运行历史导入脚本前，请确认当前数据库中已有的数据和生产流程是否允许被维护脚本
更新；这些脚本是幂等的历史维护入口，不是当前后端分析流程的一部分。

