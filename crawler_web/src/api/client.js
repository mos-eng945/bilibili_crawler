import { pinia, useAuthStore } from '@/stores'

// 开发环境默认使用同源 /api，由 Vite 代理转发到后端。
const BASE_URL = (import.meta.env.VITE_API_BASE_URL || '').replace(/\/$/, '')

// 同一账号对同一资源的相同写操作，在完成前复用同一个请求。
// 这只防止前端并发重复提交，最终幂等仍由后端保证。
const pendingMutations = new Map()

function getErrorMessage(data) {
  if (!data || typeof data !== 'object') {
    return '请求失败'
  }

  if (typeof data.detail === 'string') {
    return data.detail
  }

  if (Array.isArray(data.detail)) {
    const messages = []
    for (const item of data.detail) {
      if (item && typeof item.msg === 'string' && item.msg) {
        messages.push(item.msg)
      } else {
        messages.push('请求参数错误')
      }
    }
    return messages.join('；')
  }

  return '请求失败'
}

// 读取响应正文；空响应或非 JSON 内容使用空对象兜底。
async function readResponseData(response) {
  try {
    return await response.json()
  } catch {
    // 空响应或非 JSON 响应交给 getErrorMessage 统一处理
    return {}
  }
}

// 返回响应数据，并统一处理请求错误与登录凭证失效。
async function parseResponse(response, requestToken = '') {
  // 只处理携带登录凭证的请求，登录时的账号密码错误不触发退出。
  // 旧请求返回 401 时，也不能清除后来登录的新会话。
  const authStore = useAuthStore(pinia)
  if (response.status === 401 && requestToken && authStore.token === requestToken) {
    authStore.signOut()
  }

  const data = await readResponseData(response)

  if (!response.ok) {
    const error = new Error(getErrorMessage(data))
    error.status = response.status
    throw error
  }

  return data
}

// 统一发送请求。接口函数只需明确地址、方法、参数和凭证。
export async function requestApi(path, options = {}) {
  const { method = 'GET', body, token = '', signal } = options
  const headers = {}
  const requestOptions = { method, headers, signal }

  if (token) {
    headers.Authorization = `Bearer ${token}`
  }

  if (body !== undefined) {
    headers['Content-Type'] = 'application/json'
    requestOptions.body = JSON.stringify(body)
  }

  const response = await fetch(`${BASE_URL}${path}`, requestOptions)
  return parseResponse(response, token)
}

function buildMutationKey(path, options) {
  return JSON.stringify([
    path,
    options.method,
    options.token,
    options.body,
  ])
}

async function runAndClearMutation(requestKey, path, options) {
  try {
    return await requestApi(path, options)
  } finally {
    // 无论成功或失败，完成后都允许再次提交。
    pendingMutations.delete(requestKey)
  }
}

export function submitMutation(path, options) {
  const requestKey = buildMutationKey(path, options)

  if (pendingMutations.has(requestKey)) {
    return pendingMutations.get(requestKey)
  }

  const requestPromise = runAndClearMutation(requestKey, path, options)
  pendingMutations.set(requestKey, requestPromise)
  return requestPromise
}

export function requireToken(token) {
  if (typeof token !== 'string' || !token.trim()) {
    throw new Error('请先登录')
  }

  return token.trim()
}

export function normalizeBvid(bvid) {
  if (typeof bvid !== 'string' || !bvid.trim()) {
    throw new Error('请输入视频 BV 号')
  }

  return bvid.trim()
}

// BV 号作为路径参数编码，避免输入中的斜杠或问号改变请求地址。
export function encodeBvid(bvid) {
  return encodeURIComponent(normalizeBvid(bvid))
}

// 只加入有值的参数；保留 0 等有效值，分页默认值交给后端。
export function buildQuery(parameters) {
  const query = new URLSearchParams()

  for (const [key, value] of Object.entries(parameters)) {
    if (value === undefined || value === null || value === '') {
      continue
    }

    query.set(key, String(value))
  }

  if (query.size === 0) {
    return ''
  }

  return `?${query}`
}
