/**
 * Bearer Token 鉴权辅助模块。
 * 提供强制鉴权（requireAuth）与可选用户识别（getOptionalUserId）。
 */

import { getPool, serializeDateTimeValue } from '../db.js'
import { HttpError } from '../errors.js'
import { decodeAccessToken } from '../security.js'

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

  const db = getPool()
  const [rows] = await db.execute(
    'SELECT id, username, avatar, created_at FROM users WHERE username = ? LIMIT 1',
    [username],
  )

  if (!Array.isArray(rows) || rows.length === 0) {
    throw new HttpError(401, '用户不存在')
  }

  const user = rows[0]
  request.currentUser = {
    id: user.id,
    username: user.username,
    avatar: user.avatar,
    created_at: serializeDateTimeValue(user.created_at),
  }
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

  const db = getPool()
  const [rows] = await db.execute(
    'SELECT id FROM users WHERE username = ? LIMIT 1',
    [username],
  )

  if (!Array.isArray(rows) || rows.length === 0) {
    return null
  }

  return rows[0].id
}
