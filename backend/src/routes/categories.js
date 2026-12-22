/**
 * 学习方向分类路由。
 */

import { loadCategoriesConfig } from '../config.js'

/**
 * @param {import('fastify').FastifyInstance} app
 */
export async function registerCategoryRoutes(app) {
  app.get(
    '/api/categories',
    {
      schema: {
        tags: ['分类'],
        summary: '获取学习方向分类列表',
        description: '返回系统配置的学习方向分类清单。',
      },
    },
    async () => {
    const { categories } = loadCategoriesConfig()
    const list = []

    for (const category of categories) {
      list.push({
        id: category.id,
        name: category.name,
        description: category.description || '',
      })
    }

    return { categories: list }
  })
}
