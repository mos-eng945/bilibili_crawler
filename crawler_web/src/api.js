import { signOut, token as sessionToken } from '@/auth'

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
  if (response.status === 401 && requestToken && sessionToken.value === requestToken) {
    signOut()
  }

  const data = await readResponseData(response)

  if (!response.ok) {
    throw new Error(getErrorMessage(data))
  }

  return data
}

// 统一发送请求。接口函数只需明确地址、方法、参数和凭证。
async function requestApi(path, options = {}) {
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

function submitMutation(path, options) {
  const requestKey = buildMutationKey(path, options)

  if (pendingMutations.has(requestKey)) {
    return pendingMutations.get(requestKey)
  }

  const requestPromise = runAndClearMutation(requestKey, path, options)
  pendingMutations.set(requestKey, requestPromise)
  return requestPromise
}

function requireToken(token) {
  if (typeof token !== 'string' || !token.trim()) {
    throw new Error('请先登录')
  }

  return token.trim()
}

function normalizeBvid(bvid) {
  if (typeof bvid !== 'string' || !bvid.trim()) {
    throw new Error('请输入视频 BV 号')
  }

  return bvid.trim()
}

// BV 号作为路径参数编码，避免输入中的斜杠或问号改变请求地址。
function encodeBvid(bvid) {
  return encodeURIComponent(normalizeBvid(bvid))
}

// 只加入有值的参数；保留 0 等有效值，分页默认值交给后端。
function buildQuery(parameters) {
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

export async function getProfile(token, options = {}) {
  return requestApi('/api/user/profile', {
    token: requireToken(token),
    signal: options.signal,
  })
}

// payload 当前只支持 { avatar }，不修改本地缓存，交由调用页面处理结果。
export async function updateProfile(token, payload) {
  return submitMutation('/api/user/profile', {
    method: 'PUT',
    token: requireToken(token),
    body: payload,
  })
}

export async function getFavorites(token, options = {}) {
  return requestApi('/api/user/favorites', {
    token: requireToken(token),
    signal: options.signal,
  })
}

export async function addFavorite(token, bvid) {
  return submitMutation('/api/user/favorites', {
    method: 'POST',
    token: requireToken(token),
    body: { bvid: normalizeBvid(bvid) },
  })
}

export async function removeFavorite(token, bvid) {
  const videoId = encodeBvid(bvid)
  return submitMutation(`/api/user/favorites/${videoId}`, {
    method: 'DELETE',
    token: requireToken(token),
  })
}

export async function getSearchHistory(token, options = {}) {
  return requestApi('/api/user/search_history', {
    token: requireToken(token),
    signal: options.signal,
  })
}

export async function clearSearchHistory(token) {
  return submitMutation('/api/user/search_history', {
    method: 'DELETE',
    token: requireToken(token),
  })
}

export async function getCategories(options = {}) {
  return requestApi('/api/categories', { signal: options.signal })
}

// filters 使用后端字段名：category_id、page、page_size、sort_by。
export async function getVideos(filters = {}, options = {}) {
  const query = buildQuery({
    category_id: filters.category_id,
    page: filters.page,
    page_size: filters.page_size,
    sort_by: filters.sort_by,
  })

  return requestApi(`/api/videos${query}`, { signal: options.signal })
}

// MID 可以传入数字或数字字符串；字符串可避免大整数精度丢失。
export async function getUpVideos(mid, options = {}) {
  if (typeof mid === 'number' && !Number.isSafeInteger(mid)) {
    throw new Error('请输入有效的 UP 主 MID；大整数请使用字符串')
  }

  let upId = ''
  if (mid !== undefined && mid !== null) {
    upId = String(mid).trim()
  }

  if (!/^\d+$/.test(upId)) {
    throw new Error('请输入有效的 UP 主 MID')
  }

  return requestApi(`/api/up/${upId}/videos`, { signal: options.signal })
}

// payload 支持 query、category_id、limit、page、weights 和 filters。
// 默认匿名查询；显式传入 options.token 时，后端会记录该用户的搜索历史。
export async function recommendVideos(payload, options = {}) {
  return requestApi('/api/recommend', {
    method: 'POST',
    body: payload,
    token: options.token,
    signal: options.signal,
  })
}

// 按 BV 号查询视频详情，返回视频信息、UP 主名称和标签。
export async function getVideo(bvid, options = {}) {
  const videoId = encodeBvid(bvid)
  return requestApi(`/api/videos/${videoId}`, {
    signal: options.signal,
  })
}

export async function getVideoComments(bvid, options = {}) {
  const videoId = encodeBvid(bvid)
  let cursor = 0
  if (options.cursor !== undefined && options.cursor !== null) {
    cursor = options.cursor
  }

  const query = buildQuery({ cursor, limit: 20 })
  return requestApi(`/api/videos/${videoId}/comments${query}`, {
    signal: options.signal,
  })
}

export async function getVideoDanmaku(bvid, options = {}) {
  const videoId = encodeBvid(bvid)
  let cursor = 0
  if (options.cursor !== undefined && options.cursor !== null) {
    cursor = options.cursor
  }

  const query = buildQuery({ cursor, limit: 50 })
  return requestApi(`/api/videos/${videoId}/danmaku${query}`, {
    signal: options.signal,
  })
}

export async function getVideoSubtitles(bvid, options = {}) {
  const videoId = encodeBvid(bvid)
  return requestApi(`/api/videos/${videoId}/subtitles`, {
    signal: options.signal,
  })
}

export async function getVideoAnalysis(bvid, options = {}) {
  const videoId = encodeBvid(bvid)
  return requestApi(`/api/videos/${videoId}/analysis`, {
    signal: options.signal,
  })
}

