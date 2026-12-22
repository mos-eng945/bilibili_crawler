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

const LOGIN_USERNAME_PATTERN = /^[A-Za-z][A-Za-z0-9_]{2,19}$/

/**
 * 提取并标准化客户端 IP，限制长度不超过 64 字符。
 * @param {import('fastify').FastifyRequest} request
 * @returns {string}
 */
function getClientIp(request) {
  let rawIp = ''
  if (typeof request.ip === 'string') {
    rawIp = request.ip.trim()
  }
  if (rawIp.startsWith('::ffff:')) {
    rawIp = rawIp.slice(7)
  }
  if (!rawIp) {
    return 'unknown'
  }
  return rawIp.slice(0, 64)
}

/**
 * 按 (username, ip) 更新或插入 login_attempts 记录。
 * @param {import('@prisma/client').PrismaClient} prisma
 * @param {string} username
 * @param {string} ip
 * @param {number} failCount
 * @param {Date | null} lockedUntil
 */
async function upsertLoginAttempt(prisma, username, ip, failCount, lockedUntil) {
  await prisma.loginAttempt.upsert({
    where: {
      username_ip: {
        username,
        ip,
      },
    },
    create: {
      username,
      ip,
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
  app.post(
    '/api/auth/register',
    {
      schema: {
        tags: ['认证'],
        summary: '用户注册',
        description: '注册新账号并返回登录 JWT Token。',
        body: {
          type: 'object',
          additionalProperties: true,
          properties: {
            username: { type: 'string', description: '用户名（3-20 位，字母开头）', example: 'admin123' },
            password: { type: 'string', description: '密码（8-64 位，包含字母和数字）', example: 'Password123' },
            confirm_password: { type: 'string', description: '确认密码', example: 'Password123' },
          },
        },
      },
    },
    async (request, reply) => {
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
  app.post(
    '/api/auth/login',
    {
      schema: {
        tags: ['认证'],
        summary: '用户登录',
        description: '校验用户名密码并签发 JWT Token，连续失败会触发指数退避锁定。',
        body: {
          type: 'object',
          additionalProperties: true,
          properties: {
            username: { type: 'string', description: '用户名', example: 'admin123' },
            password: { type: 'string', description: '密码', example: 'Password123' },
          },
        },
      },
    },
    async (request) => {
      const payload = validateLoginPayload(request.body)
      const username = payload.username.trim()
      if (!LOGIN_USERNAME_PATTERN.test(username) || !payload.password) {
        throw new HttpError(400, '用户名或密码错误')
      }

      const prisma = getPrisma()
      const clientIp = getClientIp(request)
      const now = new Date()

      const user = await prisma.user.findUnique({
        where: { username },
        select: {
          id: true,
          username: true,
          password_hash: true,
          avatar: true,
        },
      })

      // 不存在的账号直接返回统一错误，不写入 login_attempts 防止表被垃圾数据撑爆
      if (!user) {
        throw new HttpError(400, '用户名或密码错误')
      }

      const attempt = await prisma.loginAttempt.findUnique({
        where: {
          username_ip: {
            username,
            ip: clientIp,
          },
        },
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

      const passwordOk = await verifyPassword(payload.password, user.password_hash)

      if (!passwordOk) {
        failCount += 1
        const durationSeconds = calculateLockSeconds(failCount)
        let nextLockDate = null
        if (durationSeconds > 0) {
          nextLockDate = new Date(now.getTime() + durationSeconds * 1000)
        }

        await upsertLoginAttempt(prisma, username, clientIp, failCount, nextLockDate)

        if (nextLockDate) {
          throw new HttpError(429, '尝试次数过多，请稍后再试')
        }
        throw new HttpError(400, '用户名或密码错误')
      }

      // 登录成功后删除当前 (username, ip) 的失败记录，不再残留 fail_count=0 的无用行
      if (attempt) {
        await prisma.loginAttempt.deleteMany({
          where: {
            username,
            ip: clientIp,
          },
        })
      }

      const token = createAccessToken(user.username)
      return {
        message: '登录成功',
        token,
        user: {
          username: user.username,
          avatar: user.avatar,
        },
      }
    },
  )

  // 退出登录：JWT 无状态，由前端清理本地会话。
  app.post(
    '/api/auth/logout',
    {
      schema: {
        tags: ['认证'],
        summary: '退出登录',
        description: '退出当前登录会话。',
      },
    },
    async () => {
      return { message: '已退出登录' }
    },
  )
}
