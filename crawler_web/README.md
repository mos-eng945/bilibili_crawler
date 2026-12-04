# Bilibili Crawler Web

基于 Vue 3、Vite 和 Vue Router 的 Web 前端，用于展示 Bilibili 数据采集
工具的界面与交互流程。

## 环境要求

- Node.js 22.18+ 或 24.12+
- npm

## 安装与启动

```sh
npm ci
npm run dev
```

## 生产构建

```sh
npm run build
```

## 代码可读性约定

- 易读性优先：使用直观命名、完整的条件分支和必要的空行，不使用三元表达式。
- 复杂处理按步骤展开，注释说明请求取消、分页、会话校验等关键行为。
- 页面负责交互与展示，API 模块负责请求，共用状态逻辑放在 composables 中；避免为简短代码增加不必要的封装。

登录与注册已接入后端，Token 和用户信息由 `src/auth.js` 保存。
刷新页面时通过 `getProfile` 校验已有 Token，并恢复最新用户信息。
携带凭证的请求返回 401 时清除会话，受保护页面返回登录页并保留跳转地址。
断网、超时或服务端错误不会直接清除会话。后续认证接口应将请求时的 Token
传给 `parseResponse`，复用 401 处理。
前端状态不是安全边界，身份和数据权限仍由后端校验。

## 登录与注册组件

- `src/views/LoginPageView.vue`、`RegisterView.vue`：各自包含页面布局、字段校验、提交、会话保存与跳转；提交期间阻止重复请求。
- `src/components/auth/AccountField.vue`、`PasswordField.vue`：登录和注册共用的账号、密码字段，封装图标和默认输入配置；确认密码也复用 `PasswordField`。输入值、错误信息与失焦事件由父表单管理。
- `src/components/auth/AuthField.vue`：共享输入框、错误提示及可选的密码显示切换，通过 `v-model` 与表单同步输入值。

前端防连点仅用于交互保护，注册幂等仍需后端通过唯一约束或事务保证。

## 前端 API 请求函数

`src/api/` 按业务域拆分了当前后端提供的 20 个业务接口（`client.js` 负责统一请求、401 处理与并发防重，`auth.js`、`user.js`、`video.js` 按领域维护，由 `src/api/index.js` 统一导出）。以下为视频查询之外的接口，
均直接返回后端响应。已有页面的接入范围见下方“已接入的界面”。

| 函数 | 方法与路径 | 参数 |
| --- | --- | --- |
| `getHealth` | `GET /api/health` | `options`（可选） |
| `registerAccount` | `POST /api/auth/register` | `payload`：用户名、密码、确认密码 |
| `loginAccount` | `POST /api/auth/login` | `payload`：用户名、密码 |
| `logoutAccount` | `POST /api/auth/logout` | `token`（可选） |
| `getProfile` | `GET /api/user/profile` | `token, options` |
| `updateProfile` | `PUT /api/user/profile` | `token, { avatar }` |
| `getFavorites` | `GET /api/user/favorites` | `token, options` |
| `addFavorite` | `POST /api/user/favorites` | `token, bvid` |
| `removeFavorite` | `DELETE /api/user/favorites/{bvid}` | `token, bvid` |
| `getSearchHistory` | `GET /api/user/search_history` | `token, options` |
| `clearSearchHistory` | `DELETE /api/user/search_history` | `token` |
| `getCategories` | `GET /api/categories` | `options`（可选） |
| `getVideos` | `GET /api/videos` | `filters, options`（均可选） |
| `getUpVideos` | `GET /api/up/{mid}/videos` | `mid, options` |
| `recommendVideos` | `POST /api/recommend` | `payload, options` |
| `getVideoAnalysis` | `GET /api/videos/{bvid}/analysis` | `bvid, options` |

`options` 均可省略。读取请求以及推荐请求支持 `options.signal` 取消请求。
用户资料、收藏、历史接口必须显式传入 Token；携带凭证的请求沿用统一的 401 处理。
分类、视频列表、UP 主视频和视频分析为公开接口，不自动附带本地 Token。
推荐接口默认匿名，传入 `options.token` 后，后端会记录该用户的搜索历史。

```js
import { token } from '@/auth'
import { getVideos, getFavorites, recommendVideos } from '@/api'

const videos = await getVideos({ page: 1, page_size: 20, sort_by: 'view' })
const favorites = await getFavorites(token.value)
const result = await recommendVideos({ query: 'Python', limit: 10 }, { token: token.value })
```

视频列表筛选支持 `category_id`、`page`、`page_size`、`sort_by`，排序可选
`score`、`view`、`time`。推荐请求支持 `query`、`category_id`、`limit`、`page`、
`weights` 和 `filters`，具体取值由后端校验。各接口响应结构保持原样，例如收藏返回
`{ favorites }`，历史返回 `{ history }`，视频列表返回 `{ videos, total, page, page_size }`。

登录、注册、退出、资料更新、收藏和清空历史的相同写请求会在并发期间复用，
完成或失败后允许重新提交。这只是前端防重复提交，不替代后端幂等。
`logoutAccount` 只调用退出接口，调用页面仍需执行 `signOut()` 清理本地会话；
账号菜单已接入该流程，即使退出请求失败也清理本地凭证。`updateProfile` 返回更新后的
资料，个人中心通过 `updateSessionUser` 更新缓存，保持原来的登录存储方式。

接口测试使用 HTTP 请求替身，不会修改真实数据库。运行：

```sh
npm test
```

后端当前没有热搜列表、采集搜索结果、导入、导出、报告或设置接口，前端未虚构请求地址。

## 已接入的界面

- 数据概览 `/overview`：“全部”加载真实视频列表，支持学习方向、排序和分页；
  “推荐”按学习关键词调用推荐接口，并记录登录用户的搜索历史；“UP 主”按 MID 查询
  已收录视频。推荐响应未返回总数，页面只显示页码，不估算总数。“热搜”显示暂未提供数据。
  筛选工具栏、分页栏和列表查询状态分别拆分为 `OverviewToolbar.vue`、`PaginationBar.vue`
  和 `src/composables/useOverviewVideos.js`。
- 列表操作中的“详情”和“分析”会携带 BV 号跳转，目标页自动查询。
- 个人中心 `/user`：查看账号与注册时间、修改头像 URL、按 BV 号收藏视频、
  刷新收藏及取消收藏。资料与收藏分别封装为 `ProfilePanel`、`FavoritesPanel`。
- 搜索历史 `/history`：查看后端返回的最近 100 条记录，清空前在页面内确认。
- 数据分析 `/analysis`：按 BV 号显示后端已收录的评分、计数、分类提示与关键词，
  没有分析结果时显示接口错误，不生成模拟分析；指标列名定义位于 `src/config/analysisFields.js`。

各页面直接通过 `async/await` 与 `AbortController` 管理请求状态，切换类型或离开页面时取消读取请求并忽略旧响应。
翻页复用上次成功提交的筛选条件，失败后保留原页便于重试。写操作在提交期间禁用相关
控件，并沿用 API 层的并发防重复提交；后端仍负责最终幂等与权限校验。
导入、导出、报告和设置继续保留占位页面。

## 视频详情接口

`src/api.js` 提供 `getVideo(bvid)`，调用 `GET /api/videos/{bvid}`，返回视频基础信息、
互动计数、UP 主名称（`up_name`）和标签（`tags`）。该接口当前公开访问，不携带 Token。
视频不存在时抛出后端返回的“视频不存在”错误；空 BV 号在请求前拦截。

```js
import { getVideo } from '@/api'

const video = await getVideo('BV1GJ411x7h7')
```

请求沿用开发环境 `/api` 代理或生产环境 `VITE_API_BASE_URL` 配置。

在数据概览（`/overview`）点击“视频”，进入独立视频查询页（`/video`），
输入 BV 号后按回车或点击“查询”，
以“字段／内容”两列表格展示视频信息，BV 号、AV 号、标题等各占一行，长内容自动换行。
该接口是单视频查询，不提供列表分页。
`src/views/VideoQueryView.vue` 提供视频信息、一级评论、视频弹幕、视频字幕四个子类型。
新页面复用公共布局并要求登录，不增加侧栏入口；可从页面顶部返回数据概览。
查询页面共用 `src/assets/data-query.css` 样式。切换子类型保留
输入的 BV 号并清除旧结果，点击查询加载对应数据。
数据概览切换分类时保留搜索框中已输入的内容。

- `getVideoComments`：`GET /api/videos/{bvid}/comments?cursor=0&limit=20`。
- `getVideoDanmaku`：`GET /api/videos/{bvid}/danmaku?cursor=0&limit=50`。
- `getVideoSubtitles`：`GET /api/videos/{bvid}/subtitles`。

以上接口当前公开访问，不携带 Token，展示后端已收录数据，不触发实时采集。
评论、弹幕响应为 `{ items, next_cursor }`，点击“加载更多”追加下一页；
`next_cursor` 为空表示结束。字幕响应为 `{ items }`，一次加载全部分段，包含分 P、
语言、开始和结束时间。仅展示软字幕与 AI 字幕，不提供硬字幕识别或子评论正文。
后端暂未返回总数、动态列和 `has_more`，页面仅显示已加载条数，按游标判断后续页，
并从实际记录字段生成列。空结果表示无已收录记录，不代表视频不存在。

`src/composables/useVideoQuery.js` 管理请求取消、防连点和游标分页，按数据类型明确调用
对应 API，并将记录更新和游标处理集中在 `updateRecords` 中。追加失败保留
已加载记录，允许重试；加载更多始终使用上次成功查询的 BV 号，不受未提交输入影响。
`src/config/videoResources.js` 分别维护评论、弹幕、字幕的中文字段名。

`src/components/DataTable.vue` 负责表格、加载状态、空状态及错误展示；
表格高度随内容增长，空状态保留较小留白，达到可视区上限后在表格内滚动。
`src/config/videoFields.js` 提供返回字段的中文列名。查询期间阻止重复提交，切换类型
或离开页面时取消请求，避免旧结果出现在新页面。
