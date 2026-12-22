/**
 * 用户资料路由。
 */

import { getPrisma, serializeDateTimeValue } from '../db.js'
import { HttpError } from '../errors.js'
import { invalidateAuthUserCache, requireAuth } from '../plugins/auth.js'
import { validateProfileUpdatePayload } from '../validators.js'

/**
 * @param {import('fastify').FastifyInstance} app
 */
export async function registerUserRoutes(app) {
  // 获取当前用户资料
  app.get(
    '/api/user/profile',
    {
      preHandler: requireAuth,
      schema: {
        tags: ['用户'],
        summary: '获取当前用户资料',
        security: [{ bearerAuth: [] }],
      },
    },
    async (request) => {
      const user = request.currentUser
      return {
        username: user.username,
        avatar: user.avatar,
        created_at: String(user.created_at),
      }
    },
  )

  // 更新当前用户资料（头像）
  app.put(
    '/api/user/profile',
    {
      preHandler: requireAuth,
      schema: {
        tags: ['用户'],
        summary: '更新当前用户资料',
        description: '更新当前登录用户的头像地址。',
        security: [{ bearerAuth: [] }],
        body: {
          type: 'object',
          additionalProperties: true,
          properties: {
            avatar: { type: 'string', description: '头像 URL（1-512 字符）', example: 'https://example.com/avatar.png' },
          },
        },
      },
    },
    async (request) => {
      const payload = validateProfileUpdatePayload(request.body)
      const prisma = getPrisma()
      const username = request.currentUser.username

      let updated
      try {
        updated = await prisma.user.update({
          where: { username },
          data: { avatar: payload.avatar },
          select: {
            username: true,
            avatar: true,
            created_at: true,
          },
        })
      } catch (error) {
        if (error && error.code === 'P2025') {
          throw new HttpError(401, '用户不存在')
        }
        throw error
      }

      invalidateAuthUserCache(username)

      return {
        username: updated.username,
        avatar: updated.avatar,
        created_at: String(serializeDateTimeValue(updated.created_at)),
      }
    },
  )
}
