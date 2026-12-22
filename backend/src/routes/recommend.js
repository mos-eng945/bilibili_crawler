/**
 * 学习视频推荐路由。
 */

import {
  getConfigFloat,
  loadCategoriesConfig,
  loadRecommendConfig,
} from '../config.js'
import { HttpError } from '../errors.js'
import { getOptionalUserId } from '../plugins/auth.js'
import { classifyQueryInPython } from '../services/pythonBridge.js'
import {
  querySearchTable,
  replaceSearchTableIfNeeded,
} from '../services/recommendService.js'
import { validateRecommendPayload } from '../validators.js'

const RECOMMEND_CONFIG = loadRecommendConfig()
const DEFAULT_WEIGHTS = {
  semantic_similarity: getConfigFloat(RECOMMEND_CONFIG, 'weights', 'semantic_similarity', 0.5),
  popularity: getConfigFloat(RECOMMEND_CONFIG, 'weights', 'popularity', 0.1),
  sentiment: getConfigFloat(RECOMMEND_CONFIG, 'weights', 'sentiment', 0.2),
  comment_quality: getConfigFloat(RECOMMEND_CONFIG, 'weights', 'comment_quality', 0.2),
}

/**
 * @param {import('fastify').FastifyInstance} app
 */
export async function registerRecommendRoutes(app) {
  app.post(
    '/api/recommend',
    {
      schema: {
        tags: ['推荐'],
        summary: '获取学习视频推荐结果',
        description: '根据查询关键词、分类、权重与筛选条件返回当前用户的综合推荐视频列表（数据按用户隔离）。',
        security: [{ bearerAuth: [] }],
        body: {
          type: 'object',
          additionalProperties: true,
          properties: {
            query: { type: 'string', description: '搜索关键词（1-200 字符）', example: 'Python 爬虫' },
            category_id: { type: 'string', description: '可选，学习方向分类 ID', example: 'programming' },
            limit: { type: 'integer', description: '每页数量（1-50）', example: 20 },
            page: { type: 'integer', description: '页码（从 1 开始）', example: 1 },
            force: { type: 'boolean', description: '可选，传 true 时忽略缓存强制重新采集', example: false },
            weights: {
              type: 'object',
              description: '可选，评分权重配置',
              additionalProperties: true,
              properties: {
                semantic_similarity: { type: 'number', example: 0.5 },
                popularity: { type: 'number', example: 0.1 },
                sentiment: { type: 'number', example: 0.2 },
                comment_quality: { type: 'number', example: 0.2 },
              },
            },
            filters: {
              type: 'object',
              description: '可选，时长与排序筛选',
              additionalProperties: true,
              properties: {
                duration_min: { type: 'integer', description: '最小时长（秒）' },
                duration_max: { type: 'integer', description: '最大时长（秒）' },
                sort_by: { type: 'string', description: '排序方式：score | relevance | view | time', example: 'score' },
              },
            },
          },
        },
      },
    },
    async (request) => {
    const payload = validateRecommendPayload(request.body, DEFAULT_WEIGHTS)
    const { categories } = loadCategoriesConfig()
    const filters = payload.filters

    if (
      filters.duration_min !== null &&
      filters.duration_max !== null &&
      filters.duration_min > filters.duration_max
    ) {
      throw new HttpError(400, 'duration_min 不能大于 duration_max')
    }

    const keyword = payload.query.trim()
    if (!keyword) {
      throw new HttpError(400, '搜索关键词不能为空')
    }

    let category
    let candidates
    if (payload.category_id) {
      let categoryName = payload.category_id
      for (const item of categories) {
        if (item.id === payload.category_id) {
          if (item.name) {
            categoryName = item.name
          }
          break
        }
      }
      category = { id: payload.category_id, name: categoryName }
      candidates = [{ id: payload.category_id, name: categoryName }]
    } else {
      const classified = await classifyQueryInPython(payload.query)
      category = classified.category
      candidates = classified.candidates
    }

    const userId = await getOptionalUserId(request)
    if (userId === null) {
      throw new HttpError(401, '请先登录后再使用推荐搜索')
    }

    const rawBody = request.body || {}
    const force = Boolean(rawBody.force || rawBody.refresh)

    await replaceSearchTableIfNeeded(keyword, categories, userId, { force })
    const pageResult = await querySearchTable(payload, keyword, userId)

    return {
      category,
      candidates,
      ...pageResult,
    }
  })
}
