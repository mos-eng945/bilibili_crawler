/**
 * 健康检查路由。
 */

/**
 * @param {import('fastify').FastifyInstance} app
 */
export async function registerHealthRoutes(app) {
  app.get('/api/health', async () => {
    return { status: 'ok' }
  })
}
