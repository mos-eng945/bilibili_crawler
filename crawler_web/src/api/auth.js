import { requestApi, submitMutation } from './client'

export async function getHealth(options = {}) {
  return requestApi('/api/health', { signal: options.signal })
}

// 提交注册信息，返回登录凭证和用户信息。
export async function registerAccount(payload) {
  return submitMutation('/api/auth/register', {
    method: 'POST',
    body: payload,
  })
}

// 提交账号密码，返回登录凭证和用户信息。
export async function loginAccount(payload) {
  return submitMutation('/api/auth/login', {
    method: 'POST',
    body: payload,
  })
}

// 后端退出接口不撤销 JWT；页面仍需调用 auth.js 的 signOut 清理本地会话。
export async function logoutAccount(token = '') {
  return submitMutation('/api/auth/logout', { method: 'POST', token })
}
