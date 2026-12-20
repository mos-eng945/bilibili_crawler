/**
 * 用户注册、登录、退出路由。
 */

import { AUTH_CONFIG } from '../config.js'
import { getPrisma } from '../db.js'
import { HttpError } from '../errors.js'
import {
  calculateLockSeconds,
  createAccessToken,
  hashPassword,
  verifyPassword,
} from '../security.js'
import { validateLoginPayload, validateRegisterPayload } from '../validators.js'

/**
 * 更新或插入 login_attempts 记录。
 * @param {import('@prisma/client').PrismaClient} prisma
 * @param {string} username
 * @param {number} failCount
 * @param {Date | null} lockedUntil
 */
async function upsertLoginAttempt(prisma, username, failCount, lockedUntil) {
  await prisma.loginAttempt.upsert({
    where: { username },
    create: {
      username,
      fail_count: failCount,
      locked_until: lockedUntil,
    },
    update: {
      fail_count: failCount,
      locked_until: lockedUntil,
    },
  })
}

/**
 * @param {import('fastify').FastifyInstance} app
 */
export async function registerAuthRoutes(app) {
  // 注册账号：校验参数、检查唯一约束、保存 Argon2 哈希并签发 JWT。
  app.post('/api/auth/register', async (request, reply) => {
    const payload = validateRegisterPayload(request.body)
    const prisma = getPrisma()

    const existing = await prisma.user.findUnique({
      where: { username: payload.username },
      select: { id: true },
    })
    if (existing) {
      throw new HttpError(409, '用户名已存在')
    }

    const passwordHash = await hashPassword(payload.password)

    try {
      await prisma.user.create({
        data: {
          username: payload.username,
          password_hash: passwordHash,
          avatar: AUTH_CONFIG.defaultAvatar,
          created_at: new Date(),
        },
      })
    } catch (error) {
      // 并发重复注册时依赖数据库唯一约束保证幂等
      if (error && error.code === 'P2002') {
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
    const prisma = getPrisma()
    const now = new Date()

    const attempt = await prisma.loginAttempt.findUnique({
      where: { username: payload.username },
    })

    let failCount = 0
    let lockedUntilDate = null
    if (attempt) {
      failCount = Number(attempt.fail_count || 0)
      if (attempt.locked_until instanceof Date) {
        lockedUntilDate = attempt.locked_until
      }
    }

    if (lockedUntilDate && lockedUntilDate.getTime() > now.getTime()) {
      throw new HttpError(429, '尝试次数过多，请稍后再试')
    }

    const user = await prisma.user.findUnique({
      where: { username: payload.username },
      select: {
        id: true,
        username: true,
        password_hash: true,
        avatar: true,
      },
    })

    let passwordOk = false
    if (user) {
      passwordOk = await verifyPassword(payload.password, user.password_hash)
    }

    if (!passwordOk) {
      failCount += 1
      const durationSeconds = calculateLockSeconds(failCount)
      let nextLockDate = null
      if (durationSeconds > 0) {
        nextLockDate = new Date(now.getTime() + durationSeconds * 1000)
      }

      await upsertLoginAttempt(prisma, payload.username, failCount, nextLockDate)

      if (nextLockDate) {
        throw new HttpError(429, '尝试次数过多，请稍后再试')
      }
      throw new HttpError(400, '用户名或密码错误')
    }

    await upsertLoginAttempt(prisma, payload.username, 0, null)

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
