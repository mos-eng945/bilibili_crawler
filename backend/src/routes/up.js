/**
 * UP 主公开视频查询与按需替换入库路由。
 */

import { HttpError } from '../errors.js'
import { getOptionalUserId } from '../plugins/auth.js'
import { queryUpTable, replaceUpTableIfNeeded } from '../services/upService.js'

/**
 * @param {import('fastify').FastifyInstance} app
 */
export async function registerUpRoutes(app) {
  app.get(
    '/api/up/:mid/videos',
    {
      schema: {
        tags: ['UP 主'],
        summary: '获取 UP 主公开视频列表',
        description:
          '按 UP 主 MID 查询当前用户的 UP 主公开视频列表（按用户隔离：同一 MID 命中缓存直接返回，MID 变化时仅替换当前用户的缓存记录），按播放量降序返回。',
        security: [{ bearerAuth: [] }],
        params: {
          type: 'object',
          properties: {
            mid: { type: 'string', description: 'UP 主 UID（正整数）', example: '546195' },
          },
        },
        querystring: {
          type: 'object',
          additionalProperties: true,
          properties: {
            refresh: { type: 'string', description: '可选，传 true 时忽略缓存强制重新采集', example: 'false' },
          },
        },
      },
    },
    async (request) => {
      const rawMid = String(request.params.mid || '').trim()
      if (!/^\d+$/.test(rawMid)) {
        throw new HttpError(422, 'UP 主 MID 必须是正整数')
      }

      const mid = Number.parseInt(rawMid, 10)
      if (!Number.isSafeInteger(mid) || mid <= 0) {
        throw new HttpError(422, 'UP 主 MID 必须大于 0')
      }

      const userId = await getOptionalUserId(request)
      if (userId === null) {
        throw new HttpError(401, '请先登录后再查询 UP 主视频')
      }

      const query = request.query || {}
      const rawRefresh = String(query.refresh || query.force || '').trim().toLowerCase()
      const force = rawRefresh === 'true' || rawRefresh === '1'

      await replaceUpTableIfNeeded(mid, userId, { force })
      return queryUpTable(mid, userId)
    },
  )
}
