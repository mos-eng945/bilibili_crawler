/**
 * Bearer Token 鉴权辅助模块。
 * 提供强制鉴权（requireAuth）与可选用户识别（getOptionalUserId）。
 */

import { getPrisma, serializeDateTimeValue } from '../db.js'
import { HttpError } from '../errors.js'
import { decodeAccessToken } from '../security.js'

const AUTH_USER_CACHE_TTL_MS = 30 * 1000
const AUTH_USER_CACHE_MAX_SIZE = 500
/** @type {Map<string, { expiresAt: number, user: { id: number, username: string, avatar: string, created_at: unknown } }>} */
const authUserCache = new Map()

/**
 * 主动失效指定用户的鉴权缓存（例如用户更新头像资料后）。
 * @param {string} username
 */
export function invalidateAuthUserCache(username) {
  if (typeof username === 'string' && username) {
    authUserCache.delete(username)
  }
}

/**
 * 带短时内存缓存地按用户名加载用户基础信息，减少高频请求下的重复查库。
 * @param {string} username
 */
async function loadAuthUserByUsername(username) {
  const now = Date.now()
  const cached = authUserCache.get(username)
  if (cached && cached.expiresAt > now) {
    return cached.user
  }

  const prisma = getPrisma()
  const user = await prisma.user.findUnique({
    where: { username },
    select: {
      id: true,
      username: true,
      avatar: true,
      created_at: true,
    },
  })

  if (!user) {
    authUserCache.delete(username)
    return null
  }

  const normalized = {
    id: Number(user.id),
    username: user.username,
    avatar: user.avatar,
    created_at: serializeDateTimeValue(user.created_at),
  }

  if (authUserCache.size >= AUTH_USER_CACHE_MAX_SIZE) {
    authUserCache.clear()
  }
  authUserCache.set(username, {
    expiresAt: now + AUTH_USER_CACHE_TTL_MS,
    user: normalized,
  })
  return normalized
}

/**
 * 从请求头中提取 Bearer Token 字符串。
 * @param {import('fastify').FastifyRequest} request
 * @returns {string}
 */
export function extractBearerToken(request) {
  const header = request.headers.authorization
  if (typeof header !== 'string') {
    return ''
  }

  const trimmed = header.trim()
  if (!trimmed.toLowerCase().startsWith('bearer ')) {
    return ''
  }

  return trimmed.slice(7).trim()
}

/**
 * 校验当前请求的 Bearer Token，并在 request.currentUser 上挂载用户信息。
 * 未登录或凭证失效时抛出 401。
 * @param {import('fastify').FastifyRequest} request
 */
export async function requireAuth(request) {
  const token = extractBearerToken(request)
  if (!token) {
    throw new HttpError(401, '未登录')
  }

  let payload
  try {
    payload = decodeAccessToken(token)
  } catch {
    throw new HttpError(401, '登录已过期')
  }

  const username = payload.sub
  if (typeof username !== 'string' || !username) {
    throw new HttpError(401, '登录已过期')
  }

  const user = await loadAuthUserByUsername(username)
  if (!user) {
    throw new HttpError(401, '用户不存在')
  }

  request.currentUser = user
}

/**
 * 尝试解析可选的 Bearer Token 并返回用户 ID；没有或无效时返回 null。
 * @param {import('fastify').FastifyRequest} request
 * @returns {Promise<number | null>}
 */
export async function getOptionalUserId(request) {
  const token = extractBearerToken(request)
  if (!token) {
    return null
  }

  let payload
  try {
    payload = decodeAccessToken(token)
  } catch {
    return null
  }

  const username = payload.sub
  if (typeof username !== 'string' || !username) {
    return null
  }

  const user = await loadAuthUserByUsername(username)
  if (!user) {
    return null
  }

  return user.id
}
