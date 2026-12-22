/**
 * 健康检查路由。
 */

/**
 * @param {import('fastify').FastifyInstance} app
 */
export async function registerHealthRoutes(app) {
  app.get(
    '/api/health',
    {
      schema: {
        tags: ['系统健康'],
        summary: '健康检查',
        description: '检查后端服务是否正常运行。',
      },
    },
    async () => {
      return { status: 'ok' }
    },
  )
}
