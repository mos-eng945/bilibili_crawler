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

## 视频详情接口

`src/api.js` 提供 `getVideo(bvid)`，调用 `GET /api/videos/{bvid}`，返回视频基础信息、
互动计数、UP 主名称（`up_name`）和标签（`tags`）。该接口当前公开访问，不携带 Token。
视频不存在时抛出后端返回的“视频不存在”错误；空 BV 号在请求前拦截。

```js
import { getVideo } from '@/api'

const video = await getVideo('BV1GJ411x7h7')
```

请求沿用开发环境 `/api` 代理或生产环境 `VITE_API_BASE_URL` 配置。

在数据概览（`/overview`）切换到“视频”，输入 BV 号后按回车或点击“查询”，
以“字段／内容”两列表格展示视频信息，BV 号、AV 号、标题等各占一行，长内容自动换行。
该接口是单视频查询，不提供列表分页。
其他类型仍保留空表格，等待各自的后端接口。

`src/components/DataTable.vue` 负责表格、加载状态、空状态及错误展示；
表格高度随内容增长，空状态保留较小留白，达到可视区上限后在表格内滚动。
`src/config/videoFields.js` 提供返回字段的中文列名。查询期间阻止重复提交，切换类型
或离开页面时取消请求，避免旧结果出现在新页面。
