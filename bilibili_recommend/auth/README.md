# Auth Backend

FastAPI 登录后端。

## 安装依赖

```powershell
cd C:\course\data\bilibili_recommend\auth
pip install -r ..\requirements.txt
```

## 配置

复制 `.env.example` 为 `.env`，并填写真实密码和密钥：

```powershell
cd C:\course\data\bilibili_recommend\database
Copy-Item .env.example .env
```

然后编辑 `.env`，至少修改：

```text
MYSQL_PASSWORD=你的数据库密码
JWT_SECRET_KEY=随机密钥
```

## 运行

```powershell
uvicorn main:app --reload --host 127.0.0.1 --port 8000
```

接口文档：

```text
http://127.0.0.1:8000/docs
```

## 接口

```text
POST /api/auth/register
POST /api/auth/login
POST /api/auth/logout
GET  /api/user/profile
PUT  /api/user/profile
```

启动时自动创建 `users` 和 `login_attempts` 表。

## 单视频按需采集接口

后端会把 `../bilibili` 采集器放在独立子进程中执行，按 BV 号处理单个视频：

```text
POST /api/videos/{bvid}/crawl/info       采集视频信息并入库
POST /api/videos/{bvid}/crawl/comments   采集一级评论并写入数据库
POST /api/videos/{bvid}/crawl/danmaku    采集弹幕并写入数据库
POST /api/videos/{bvid}/crawl/subtitles  采集字幕并写入数据库
GET  /api/videos/{bvid}/full             返回完整数据，视频未入库时自动采集并分析
POST /api/videos/{bvid}/analysis/stop    停止该视频正在运行的分析采集任务
```

`full` 接口先检查 `videos` 是否存在该 BV 号，并统计评论、弹幕、字幕表中的实际记录
数。`videos` 中没有该 BV 号，或者三类内容记录数全部为 `0` 时，调用采集器抓取
详情、评论、弹幕和字幕，写入原始表后完成单视频分析；已有记录且至少有一类内容
时直接读取数据库，不自动重爬。缺少的评论、弹幕或字幕按空列表返回，缺失的分析
子分数按 `0.0` 处理。

推荐分析页可以调用停止接口终止该 BV 号的采集子进程。`full` 的原始数据入库、
分析结果和向量生成位于同一个未提交事务中，取消时会回滚本次写入或更新，不会把
已写入的部分数据留在数据库。

总接口的 `analysis` 返回视频分析指标以及两个综合分值：

```json
{
  "bvid": "BVxxxxx",
  "popularity": 0.78,
  "sentiment": 0.55,
  "comment_quality": 0.61,
  "danmaku_count": 500,
  "comment_count": 120,
  "subtitle_count": 300,
  "category_hint": "编程开发",
  "relevance_score": 0.0,
  "comprehensive_score": 0.42
}
```

传入可选查询参数 `?query=Python` 时，`relevance_score` 使用查询与视频文本的
相关度计算；不传时为 `0.0`。`comprehensive_score` 为该视频的基础综合分：
`0.4 * popularity + 0.3 * sentiment + 0.3 * comment_quality`。总接口顶层仍同时
返回 `video`、`comments`、`danmaku`、`subtitles` 四部分，只有 `analysis` 内是
上述分析指标和两个分值。四个单项采集接口按主键或唯一键写入或更新，不主动删除
其他已有记录，并立即重算该视频分析结果。

