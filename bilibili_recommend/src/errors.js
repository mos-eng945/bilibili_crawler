/**
 * 统一 HTTP 错误定义与 Fastify 错误处理器。
 * 保持与前端约定的 { detail: string } 错误响应结构一致。
 */

export class HttpError extends Error {
  /**
   * @param {number} statusCode
   * @param {string} detail
   * @param {string} [code]
   */
  constructor(statusCode, detail, code = 'http_error') {
    super(detail)
    this.name = 'HttpError'
    this.statusCode = statusCode
    this.detail = detail
    this.code = code
  }
}

/**
 * 为 Fastify 注册统一的错误和 404 处理逻辑。
 * @param {import('fastify').FastifyInstance} app
 */
export function registerErrorHandlers(app) {
  app.setErrorHandler((error, request, reply) => {
    if (error instanceof HttpError) {
      return reply.code(error.statusCode).send({ detail: error.detail })
    }

    // 处理 Fastify JSON Schema 校验或 JSON 解析失败错误
    if (error && error.validation) {
      let message = '请求参数错误'
      if (Array.isArray(error.validation) && error.validation.length > 0) {
        const first = error.validation[0]
        if (first && typeof first.message === 'string' && first.message) {
          message = first.message
        }
      }
      return reply.code(422).send({ detail: message })
    }

    if (error && typeof error.statusCode === 'number' && error.statusCode >= 400 && error.statusCode < 500) {
      let detail = '请求错误'
      if (typeof error.message === 'string' && error.message) {
        detail = error.message
      }
      return reply.code(error.statusCode).send({ detail })
    }

    request.log.error(error)
    return reply.code(500).send({ detail: '服务器内部错误' })
  })

  app.setNotFoundHandler((request, reply) => {
    return reply.code(404).send({ detail: '接口不存在' })
  })
}
