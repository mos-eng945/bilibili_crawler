/**
 * 学习视频推荐路由。
 */

import {
  getConfigFloat,
  loadCategoriesConfig,
  loadRecommendConfig,
} from '../config.js'
import { formatDateTime, getPool } from '../db.js'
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
  app.post('/api/recommend', async (request) => {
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

    await replaceSearchTableIfNeeded(keyword, categories)
    const pageResult = await querySearchTable(payload, keyword)

    // 已登录用户记录搜索历史
    const userId = await getOptionalUserId(request)
    if (userId !== null) {
      const db = getPool()
      let categoryIdText = ''
      if (category && category.id) {
        categoryIdText = String(category.id)
      }
      await db.execute(
        'INSERT INTO search_history (user_id, keyword, category_id, created_at) VALUES (?, ?, ?, ?)',
        [userId, keyword, categoryIdText, formatDateTime(new Date())],
      )
    }

    return {
      category,
      candidates,
      ...pageResult,
    }
  })
}
