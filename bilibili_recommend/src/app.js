/**
 * Fastify 应用工厂。
 * 统一装配 CORS、错误处理与所有业务路由，便于生产启动与单元测试复用。
 */

import { promisify } from 'node:util'
import zlib from 'node:zlib'
import cors from '@fastify/cors'
import Fastify from 'fastify'
import { registerErrorHandlers } from './errors.js'
import { registerAuthRoutes } from './routes/auth.js'
import { registerCategoryRoutes } from './routes/categories.js'
import { registerHealthRoutes } from './routes/health.js'
import { registerRecommendRoutes } from './routes/recommend.js'
import { registerUpRoutes } from './routes/up.js'
import { registerUserRoutes } from './routes/user.js'
import { registerVideoRoutes } from './routes/videos.js'

const gzipAsync = promisify(zlib.gzip)
const COMPRESS_THRESHOLD_BYTES = 1024

/**
 * 构建并配置 Fastify 实例。
 * @param {object} [options]
 * @param {boolean} [options.logger]
 * @returns {Promise<import('fastify').FastifyInstance>}
 */
export async function buildApp(options = {}) {
  let enableLogger = true
  if (typeof options.logger === 'boolean') {
    enableLogger = options.logger
  }

  const app = Fastify({
    logger: enableLogger,
  })

  await app.register(cors, {
    origin: true,
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS'],
  })

  // 大体积 JSON 响应自动启用 gzip 压缩，显著降低评论/弹幕/字幕等列表传输耗时。
  app.addHook('onSend', async (request, reply, payload) => {
    const acceptEncoding = String(request.headers['accept-encoding'] || '')
    if (!acceptEncoding.includes('gzip')) {
      return payload
    }
    if (reply.getHeader('content-encoding')) {
      return payload
    }
    if (typeof payload !== 'string' && !Buffer.isBuffer(payload)) {
      return payload
    }

    const byteLength = Buffer.byteLength(payload)
    if (byteLength < COMPRESS_THRESHOLD_BYTES) {
      return payload
    }

    const compressed = await gzipAsync(payload)
    reply.header('content-encoding', 'gzip')
    reply.header('vary', 'accept-encoding')
    reply.removeHeader('content-length')
    return compressed
  })

  registerErrorHandlers(app)

  await registerHealthRoutes(app)
  await registerAuthRoutes(app)
  await registerUserRoutes(app)
  await registerCategoryRoutes(app)
  await registerVideoRoutes(app)
  await registerUpRoutes(app)
  await registerRecommendRoutes(app)

  return app
}
