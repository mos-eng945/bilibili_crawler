/**
 * 个人任务状态查询路由（采集与分析任务，按当前登录用户隔离）。
 */

import { loadCategoriesConfig } from '../config.js'
import { HttpError } from '../errors.js'
import { requireAuth } from '../plugins/auth.js'
import { requireActiveUserCookie } from '../services/cookieService.js'
import { replaceSearchTableIfNeeded } from '../services/recommendService.js'
import {
  clearUserTasks,
  getUserTaskById,
  listUserTasks,
} from '../services/taskService.js'
import { replaceUpTableIfNeeded } from '../services/upService.js'
import {
  analyzeVideo,
  crawlAllParts,
  crawlContentParts,
  crawlSinglePart,
} from '../services/videoService.js'
import { parseIntQuery, parsePositiveBigIntId, validateBvid } from '../validators.js'

const TASK_SCHEMA = {
  type: 'object',
  properties: {
    id: { type: 'integer' },
    bvid: { type: 'string' },
    task_type: { type: 'string' },
    status: { type: 'string' },
    message: { type: 'string' },
    error_message: { type: 'string' },
    started_at: { type: 'string' },
    finished_at: { type: ['string', 'null'] },
  },
}

const ERROR_SCHEMA = {
  type: 'object',
  properties: {
    detail: { type: 'string' },
  },
}

/**
 * @param {import('fastify').FastifyInstance} app
 */
export async function registerTaskRoutes(app) {
  app.get(
    '/api/tasks',
    {
      preHandler: requireAuth,
      schema: {
        tags: ['任务状态'],
        summary: '获取当前用户的采集与分析任务列表',
        description: '返回当前登录用户最近的采集与分析任务记录（严格按 user_id 隔离）。',
        security: [{ bearerAuth: [] }],
        querystring: {
          type: 'object',
          additionalProperties: true,
          properties: {
            bvid: { type: 'string', description: '可选，按视频 BV 号筛选' },
            status: { type: 'string', description: '可选，按状态筛选：running | succeeded | failed | cancelled' },
            limit: { type: 'string', description: '返回条数（1-200，默认 50）', example: '50' },
          },
        },
        response: {
          200: {
            type: 'object',
            properties: {
              items: { type: 'array', items: TASK_SCHEMA },
              total: { type: 'integer' },
            },
          },
          401: ERROR_SCHEMA,
        },
      },
    },
    async (request) => {
      const query = request.query || {}
      const limit = parseIntQuery(query.limit, 50, 1, 200, 'limit')
      let bvid = ''
      if (typeof query.bvid === 'string') {
        bvid = query.bvid.trim()
      }
      let status = ''
      if (typeof query.status === 'string') {
        status = query.status.trim()
      }

      return listUserTasks(request.currentUser.id, { bvid, status, limit })
    },
  )

  app.get(
    '/api/tasks/:id',
    {
      preHandler: requireAuth,
      schema: {
        tags: ['任务状态'],
        summary: '获取单条任务状态',
        description: '按任务 ID 查询当前登录用户的采集或分析任务状态。',
        security: [{ bearerAuth: [] }],
        params: {
          type: 'object',
          properties: {
            id: { type: 'string', description: '任务 ID' },
          },
          required: ['id'],
        },
        response: {
          200: TASK_SCHEMA,
          401: ERROR_SCHEMA,
          404: ERROR_SCHEMA,
        },
      },
    },
    async (request) => {
      const taskId = parsePositiveBigIntId(request.params.id, 'id')
      const task = await getUserTaskById(request.currentUser.id, taskId)
      if (!task) {
        throw new HttpError(404, '任务记录不存在')
      }
      return task
    },
  )

  app.post(
    '/api/tasks/:id/retry',
    {
      preHandler: requireAuth,
      schema: {
        tags: ['任务状态'],
        summary: '重新执行历史任务（重新采集 / 重新分析）',
        description: '按历史任务记录在后台重新发起采集或分析任务（严格校验任务归属；运行中的任务不可重复提交）。',
        security: [{ bearerAuth: [] }],
        params: {
          type: 'object',
          properties: {
            id: { type: 'string', description: '任务 ID' },
          },
          required: ['id'],
        },
        response: {
          200: {
            type: 'object',
            properties: {
              message: { type: 'string' },
              task_type: { type: 'string' },
              bvid: { type: 'string' },
            },
          },
          400: ERROR_SCHEMA,
          401: ERROR_SCHEMA,
          404: ERROR_SCHEMA,
          409: ERROR_SCHEMA,
        },
      },
    },
    async (request) => {
      const userId = request.currentUser.id
      const taskId = parsePositiveBigIntId(request.params.id, 'id')
      const task = await getUserTaskById(userId, taskId)
      if (!task) {
        throw new HttpError(404, '任务记录不存在')
      }
      if (task.status === 'running') {
        throw new HttpError(409, '该任务正在运行中，请勿重复提交')
      }

      const taskType = String(task.task_type || '').trim()
      const target = String(task.bvid || '').trim()

      // 采集类任务提前校验用户是否启用了自己的 Bilibili Cookie
      if (taskType !== 'analysis') {
        await requireActiveUserCookie(userId)
      }

      let runner = null
      let actionLabel = '采集'

      if (taskType === 'crawl_all') {
        const bvid = validateBvid(target)
        runner = () => crawlAllParts(bvid, userId)
      } else if (taskType === 'crawl_content') {
        const bvid = validateBvid(target)
        runner = () => crawlContentParts(bvid, userId)
      } else if (taskType === 'crawl_info') {
        const bvid = validateBvid(target)
        runner = () => crawlSinglePart(bvid, 'info', userId)
      } else if (taskType === 'crawl_comments') {
        const bvid = validateBvid(target)
        runner = () => crawlSinglePart(bvid, 'comments', userId)
      } else if (taskType === 'crawl_danmaku') {
        const bvid = validateBvid(target)
        runner = () => crawlSinglePart(bvid, 'danmaku', userId)
      } else if (taskType === 'crawl_subtitles') {
        const bvid = validateBvid(target)
        runner = () => crawlSinglePart(bvid, 'subtitles', userId)
      } else if (taskType === 'analysis') {
        const bvid = validateBvid(target)
        actionLabel = '分析'
        runner = () => analyzeVideo(bvid, null, userId)
      } else if (taskType === 'crawl_recommend') {
        if (!target) {
          throw new HttpError(400, '缺少推荐搜索关键词，无法重新采集')
        }
        const { categories } = loadCategoriesConfig()
        runner = () => replaceSearchTableIfNeeded(target, categories, userId, { force: true })
      } else if (taskType === 'crawl_up') {
        let rawMid = target
        if (rawMid.startsWith('UP:')) {
          rawMid = rawMid.slice(3).trim()
        }
        if (!/^\d+$/.test(rawMid)) {
          throw new HttpError(400, 'UP 主 MID 无效，无法重新采集')
        }
        const mid = Number.parseInt(rawMid, 10)
        runner = () => replaceUpTableIfNeeded(mid, userId, { force: true })
      } else {
        throw new HttpError(400, `暂不支持重试该任务类型：${taskType}`)
      }

      // 后台异步执行，状态由对应服务写入 video_tasks，避免长时间阻塞 HTTP 请求
      Promise.resolve()
        .then(() => runner())
        .catch(() => {})

      return {
        message: `已重新发起${actionLabel}任务，正在后台执行`,
        task_type: taskType,
        bvid: target,
      }
    },
  )

  app.delete(
    '/api/tasks',
    {
      preHandler: requireAuth,
      schema: {
        tags: ['任务状态'],
        summary: '清空当前用户的已结束任务记录',
        description: '删除当前登录用户所有非 running 状态的任务记录（严格按 user_id 隔离）。',
        security: [{ bearerAuth: [] }],
        response: {
          200: {
            type: 'object',
            properties: {
              message: { type: 'string' },
              deleted: { type: 'integer' },
            },
          },
          401: ERROR_SCHEMA,
        },
      },
    },
    async (request) => {
      const deleted = await clearUserTasks(request.currentUser.id)
      return {
        message: '已清空任务记录',
        deleted,
      }
    },
  )
}
