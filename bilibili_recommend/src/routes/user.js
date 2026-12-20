/**
 * 用户资料与搜索历史路由。
 */

import { getPool, serializeDateTimeValue } from '../db.js'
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
    const db = getPool()
    const username = request.currentUser.username

    const [updateResult] = await db.execute(
      'UPDATE users SET avatar = ? WHERE username = ?',
      [payload.avatar, username],
    )

    if (!updateResult || updateResult.affectedRows === 0) {
      throw new HttpError(401, '用户不存在')
    }

    const [rows] = await db.execute(
      'SELECT username, avatar, created_at FROM users WHERE username = ? LIMIT 1',
      [username],
    )
    if (!Array.isArray(rows) || rows.length === 0) {
      throw new HttpError(401, '用户不存在')
    }

    const updated = rows[0]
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
      const db = getPool()
      const [rows] = await db.execute(
        `SELECT keyword, category_id, created_at
         FROM search_history
         WHERE user_id = ?
         ORDER BY id DESC
         LIMIT 100`,
        [request.currentUser.id],
      )

      const history = []
      if (Array.isArray(rows)) {
        for (const row of rows) {
          history.push({
            keyword: row.keyword,
            category_id: row.category_id,
            created_at: String(serializeDateTimeValue(row.created_at)),
          })
        }
      }

      return { history }
    },
  )

  // 清空当前用户搜索历史
  app.delete(
    '/api/user/search_history',
    { preHandler: requireAuth },
    async (request) => {
      const db = getPool()
      await db.execute('DELETE FROM search_history WHERE user_id = ?', [
        request.currentUser.id,
      ])
      return { message: '已清空搜索历史' }
    },
  )
}
