/**
 * Fastify 应用工厂。
 * 统一装配 CORS、错误处理与所有业务路由，便于生产启动与单元测试复用。
 */

import { promisify } from 'node:util'
import zlib from 'node:zlib'
import cors from '@fastify/cors'
import swagger from '@fastify/swagger'
import swaggerUi from '@fastify/swagger-ui'
import Fastify from 'fastify'
import { registerErrorHandlers } from './errors.js'
import { registerAuthRoutes } from './routes/auth.js'
import { registerCategoryRoutes } from './routes/categories.js'
import { registerCookieRoutes } from './routes/cookies.js'
import { registerHealthRoutes } from './routes/health.js'
import { registerRecommendRoutes } from './routes/recommend.js'
import { registerTaskRoutes } from './routes/tasks.js'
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
    ajv: {
      customOptions: {
        keywords: ['example'],
      },
    },
  })

  await app.register(cors, {
    origin: true,
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS'],
  })

  const isProduction = process.env.NODE_ENV === 'production'
  const enableSwaggerDocs =
    !isProduction || process.env.ENABLE_SWAGGER_DOCS === 'true'

  if (enableSwaggerDocs) {
    await app.register(swagger, {
      openapi: {
        openapi: '3.0.3',
        info: {
          title: 'Bilibili 数据分析与推荐系统 API',
          description: 'Fastify 后端接口文档，包含认证、用户、Bilibili Cookie 管理、视频与推荐接口。',
          version: '1.0.0',
        },
        components: {
          securitySchemes: {
            bearerAuth: {
              type: 'http',
              scheme: 'bearer',
              bearerFormat: 'JWT',
            },
          },
        },
        tags: [
          { name: '系统健康', description: '服务健康检查接口' },
          { name: '认证', description: '账号注册、登录与退出' },
          { name: '用户', description: '当前用户资料查询与更新' },
          { name: 'Bilibili Cookie', description: '当前用户的 Bilibili Cookie 增删改查' },
          { name: '分类', description: '学习方向分类列表' },
          { name: '视频查询', description: '视频列表、详情、评论、弹幕与字幕只读查询' },
          { name: '视频采集', description: '单视频按需外部采集（需当前用户 Cookie，只写原始表）' },
          { name: '视频分析', description: '基于库内数据执行/查询/停止 NLP 分析（无需 Cookie）' },
          { name: '任务状态', description: '当前用户的采集与分析任务状态查询' },
          { name: 'UP 主', description: 'UP 主公开视频采集与列表查询' },
          { name: '推荐', description: '学习视频关键词检索与综合推荐' },
        ],
      },
    })

    await app.register(swaggerUi, {
      routePrefix: '/docs',
      uiConfig: {
        docExpansion: 'list',
        deepLinking: false,
        persistAuthorization: true,
      },
    })
  }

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
  await registerCookieRoutes(app)
  await registerCategoryRoutes(app)
  await registerVideoRoutes(app)
  await registerTaskRoutes(app)
  await registerUpRoutes(app)
  await registerRecommendRoutes(app)

  return app
}
