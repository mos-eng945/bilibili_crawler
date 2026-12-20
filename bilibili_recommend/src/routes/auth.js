/**
 * 用户注册、登录、退出路由。
 */

import { AUTH_CONFIG } from '../config.js'
import { formatDateTime, getPool } from '../db.js'
import { HttpError } from '../errors.js'
import {
  calculateLockSeconds,
  createAccessToken,
  hashPassword,
  verifyPassword,
} from '../security.js'
import { validateLoginPayload, validateRegisterPayload } from '../validators.js'

/**
 * 把数据库中的 DATETIME 字符串或 Date 对象解析为 Date。
 * @param {unknown} value
 * @returns {Date | null}
 */
function parseDbDateTime(value) {
  if (!value) {
    return null
  }
  if (value instanceof Date) {
    return value
  }
  if (typeof value === 'string') {
    const normalized = value.replace(' ', 'T')
    const parsed = new Date(normalized)
    if (!Number.isNaN(parsed.getTime())) {
      return parsed
    }
  }
  return null
}

/**
 * 更新或插入 login_attempts 记录。
 * @param {import('mysql2/promise').Pool} db
 * @param {string} username
 * @param {number} failCount
 * @param {string | null} lockedUntil
 */
async function upsertLoginAttempt(db, username, failCount, lockedUntil) {
  await db.execute(
    `INSERT INTO login_attempts (username, fail_count, locked_until)
     VALUES (?, ?, ?)
     ON DUPLICATE KEY UPDATE
       fail_count = VALUES(fail_count),
       locked_until = VALUES(locked_until)`,
    [username, failCount, lockedUntil],
  )
}

/**
 * @param {import('fastify').FastifyInstance} app
 */
export async function registerAuthRoutes(app) {
  // 注册账号：校验参数、检查唯一约束、保存 Argon2 哈希并签发 JWT。
  app.post('/api/auth/register', async (request, reply) => {
    const payload = validateRegisterPayload(request.body)
    const db = getPool()

    const [existingRows] = await db.execute(
      'SELECT id FROM users WHERE username = ? LIMIT 1',
      [payload.username],
    )
    if (Array.isArray(existingRows) && existingRows.length > 0) {
      throw new HttpError(409, '用户名已存在')
    }

    const passwordHash = await hashPassword(payload.password)
    const nowText = formatDateTime(new Date())

    try {
      await db.execute(
        'INSERT INTO users (username, password_hash, avatar, created_at) VALUES (?, ?, ?, ?)',
        [payload.username, passwordHash, AUTH_CONFIG.defaultAvatar, nowText],
      )
    } catch (error) {
      // 并发重复注册时依赖数据库唯一约束保证幂等
      if (error && error.code === 'ER_DUP_ENTRY') {
        throw new HttpError(409, '用户名已存在')
      }
      throw error
    }

    const token = createAccessToken(payload.username)
    return reply.code(201).send({
      message: '注册成功',
      token,
      user: {
        username: payload.username,
        avatar: AUTH_CONFIG.defaultAvatar,
      },
    })
  })

  // 登录账号：处理失败次数统计和指数退避锁定。
  app.post('/api/auth/login', async (request) => {
    const payload = validateLoginPayload(request.body)
    const db = getPool()
    const now = new Date()

    const [attemptRows] = await db.execute(
      'SELECT username, fail_count, locked_until FROM login_attempts WHERE username = ? LIMIT 1',
      [payload.username],
    )

    let failCount = 0
    let lockedUntilDate = null
    if (Array.isArray(attemptRows) && attemptRows.length > 0) {
      failCount = Number(attemptRows[0].fail_count || 0)
      lockedUntilDate = parseDbDateTime(attemptRows[0].locked_until)
    }

    if (lockedUntilDate && lockedUntilDate.getTime() > now.getTime()) {
      throw new HttpError(429, '尝试次数过多，请稍后再试')
    }

    const [userRows] = await db.execute(
      'SELECT id, username, password_hash, avatar FROM users WHERE username = ? LIMIT 1',
      [payload.username],
    )

    let user = null
    if (Array.isArray(userRows) && userRows.length > 0) {
      user = userRows[0]
    }

    let passwordOk = false
    if (user) {
      passwordOk = await verifyPassword(payload.password, user.password_hash)
    }

    if (!passwordOk) {
      failCount += 1
      const durationSeconds = calculateLockSeconds(failCount)
      let lockedUntilText = null
      if (durationSeconds > 0) {
        const nextLockDate = new Date(now.getTime() + durationSeconds * 1000)
        lockedUntilText = formatDateTime(nextLockDate)
      }

      await upsertLoginAttempt(db, payload.username, failCount, lockedUntilText)

      if (lockedUntilText) {
        throw new HttpError(429, '尝试次数过多，请稍后再试')
      }
      throw new HttpError(400, '用户名或密码错误')
    }

    await upsertLoginAttempt(db, payload.username, 0, null)

    const token = createAccessToken(user.username)
    return {
      message: '登录成功',
      token,
      user: {
        username: user.username,
        avatar: user.avatar,
      },
    }
  })

  // 退出登录：JWT 无状态，由前端清理本地会话。
  app.post('/api/auth/logout', async () => {
    return { message: '已退出登录' }
  })
}
