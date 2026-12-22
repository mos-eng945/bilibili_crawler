# Bilibili 数据采集器

基于 Python、Playwright 和 PySide6 的 Bilibili 数据采集工具，提供命令行（`bilibili`）与 Qt 图形界面（`bilibili-gui`），支持采集视频公开信息、一级评论、软字幕（含 AI 字幕）、弹幕、关键词搜索、UP 主公开视频和热搜榜单。

> 本项目调用 Bilibili Web 端接口，并非官方开放平台 API；接口字段与风控策略可能随网站更新变化。
> 详细的接口清单、WBI 签名、输出字段、并发与限速机制见 [`intro.md`](intro.md)。

## 环境要求

- Python 3.14 或更高版本
- Google Chrome、Microsoft Edge 或 Playwright Chromium（用于人工登录获取 Cookie）
- 可正常登录的 Bilibili 账号

## 安装

建议在独立虚拟环境或 conda 环境中安装：

```powershell
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -e .
```

按需安装可选依赖：

```powershell
pip install -e ".[gui]"      # Qt 图形界面（PySide6）
pip install -e ".[dev]"      # 重新编译 dm.proto 所需的 grpcio-tools
pip install -e ".[dev,gui]"  # 两者都安装
```

本机没有 Chrome 或 Edge 时，可安装 Playwright 自带 Chromium：

```powershell
python -m playwright install chromium
```

## 快速开始

### 图形界面

```powershell
bilibili-gui
# 或兼容入口
python qt_app.py
```

### 常用命令

安装后统一使用 `bilibili` 命令，每次必须指定一项操作（不填 BV 号时默认使用 `config.py` 中的 `DEFAULT_BVID`）：

```powershell
# 确认或刷新登录状态
bilibili -l

# 单视频采集：信息 / 一级评论 / 字幕 / 弹幕 / 4 路并行全采
bilibili -i BV1GJ411x7h7
bilibili -c BV1GJ411x7h7
bilibili -s BV1GJ411x7h7 -p 1,3 --language ai-zh
bilibili -d BV1GJ411x7h7 -p 1,3
bilibili -a BV1GJ411x7h7

# 批量粗爬：关键词搜索 / UP 主公开视频 / 热搜榜单
bilibili -k "Python 教程" --search-page 2,4 --page-size 30 -w 3
bilibili -m 267068018 --page-size 50 -w 3
bilibili -H --limit 20

# 粗爬完成后自动对结果中的 BVID 执行精爬（默认 3 并发，最大 5）
bilibili -k "Python 教程" --with-details --detail-workers 3
bilibili -m 267068018 --with-details --detail-workers 3
bilibili -H --limit 20 --with-details --detail-workers 3
```

## 数据目录

登录状态 `bilibili_state.json`（含敏感 Cookie，勿提交或分享）与输出目录 `output/` 默认位于 `crawler/` 下，可通过环境变量 `BILIBILI_DATA_DIR` 指定独立目录：

```powershell
$env:BILIBILI_DATA_DIR = "D:\bilibili-data"
bilibili -i BV1GJ411x7h7
```

conda 环境可固化该变量：

```powershell
conda env config vars set BILIBILI_DATA_DIR="D:\bilibili-data"
conda activate <环境名>
```

## 详细文档

- 完整接口、项目结构、字段定义、输出目录与限制说明：[`intro.md`](intro.md)
- 仓库总览与前后端说明：[`../README.md`](../README.md)
