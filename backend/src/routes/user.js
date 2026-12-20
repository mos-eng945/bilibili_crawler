/**
 * 用户资料与搜索历史路由。
 */

import { getPrisma, serializeDateTimeValue } from '../db.js'
import { HttpError } from '../errors.js'
import { requireAuth } from '../plugins/auth.js'
import { validateProfileUpdatePayload } from '../validators.js'

/**
 * @param {import('fastify').FastifyInstance} app
 */
export async function registerUserRoutes(app) {
  // 获取当前用户资料
  app.get('/api/user/profile', { preHandler: requireAuth }, async (request) => {
    const user = request.currentUser
    return {
      username: user.username,
      avatar: user.avatar,
      created_at: String(user.created_at),
    }
  })

  // 更新当前用户资料（头像）
  app.put('/api/user/profile', { preHandler: requireAuth }, async (request) => {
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

    return {
      username: updated.username,
      avatar: updated.avatar,
      created_at: String(serializeDateTimeValue(updated.created_at)),
    }
  })

  // 获取当前用户最近 100 条搜索历史
  app.get(
    '/api/user/search_history',
    { preHandler: requireAuth },
    async (request) => {
      const prisma = getPrisma()
      const rows = await prisma.searchHistory.findMany({
        where: { user_id: BigInt(request.currentUser.id) },
        orderBy: { id: 'desc' },
        take: 100,
        select: {
          keyword: true,
          category_id: true,
          created_at: true,
        },
      })

      const history = []
      for (const row of rows) {
        history.push({
          keyword: row.keyword,
          category_id: row.category_id,
          created_at: String(serializeDateTimeValue(row.created_at)),
        })
      }

      return { history }
    },
  )

  // 清空当前用户搜索历史
  app.delete(
    '/api/user/search_history',
    { preHandler: requireAuth },
    async (request) => {
      const prisma = getPrisma()
      await prisma.searchHistory.deleteMany({
        where: { user_id: BigInt(request.currentUser.id) },
      })
      return { message: '已清空搜索历史' }
    },
  )
}
