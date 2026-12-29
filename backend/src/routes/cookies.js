/**
 * Bilibili Cookie 管理路由。
 * 所有接口均要求登录态并按当前用户 user_id 隔离。
 * Cookie 凭证仅通过本机浏览器登录获取并在服务端 AES-256-GCM 加密存储，接口绝不向客户端返回 Cookie 原文或片段。
 */

import { getPrisma, serializeDateTimeValue } from '../db.js'
import { HttpError } from '../errors.js'
import { requireAuth } from '../plugins/auth.js'
import { encryptCookieValue } from '../security.js'
import {
  generateBilibiliQrLoginSession,
  pollBilibiliQrLoginSession,
} from '../services/bilibiliQrService.js'
import { loginBilibiliInBrowser } from '../services/pythonBridge.js'
import {
  parsePositiveBigIntId,
  validateCookieUpdatePayload,
} from '../validators.js'

const COOKIE_META_SCHEMA = {
  type: 'object',
  properties: {
    id: { type: 'integer' },
    name: { type: 'string' },
    remark: { type: 'string' },
    is_active: { type: 'boolean' },
    created_at: { type: 'string' },
    updated_at: { type: 'string' },
  },
}

const COOKIE_META_SELECT = {
  id: true,
  name: true,
  remark: true,
  is_active: true,
  created_at: true,
  updated_at: true,
}

const ERROR_SCHEMA = {
  type: 'object',
  properties: {
    detail: { type: 'string' },
  },
}

/**
 * 格式化数据库记录为不含任何 Cookie 凭证内容的元数据对象。
 * @param {object} row
 */
function formatCookieMeta(row) {
  return {
    id: Number(row.id),
    name: String(row.name || ''),
    remark: String(row.remark || ''),
    is_active: Boolean(row.is_active),
    created_at: String(serializeDateTimeValue(row.created_at)),
    updated_at: String(serializeDateTimeValue(row.updated_at)),
  }
}

/**
 * 解析可选的 is_active 查询参数。
 * @param {unknown} rawValue
 * @returns {boolean | null}
 */
function parseOptionalBooleanFilter(rawValue) {
  if (rawValue === undefined || rawValue === null || rawValue === '') {
    return null
  }
  if (rawValue === true || rawValue === 'true' || rawValue === '1') {
    return true
  }
  if (rawValue === false || rawValue === 'false' || rawValue === '0') {
    return false
  }
  throw new HttpError(422, 'is_active 查询参数只支持 true 或 false')
}

/**
 * 解析并校验登录保存 Cookie 时的可选名称、备注和启用状态。
 * @param {unknown} rawBody
 */
function parseLoginCookieOptions(rawBody) {
  let body = {}
  if (rawBody && typeof rawBody === 'object') {
    body = rawBody
  }

  let customName = ''
  if (typeof body.name === 'string') {
    customName = body.name.trim()
    if (customName.length > 64) {
      throw new HttpError(422, 'Cookie 名称长度不能超过 64 个字符')
    }
  }

  let customRemark = null
  if (typeof body.remark === 'string') {
    const trimmedRemark = body.remark.trim()
    if (trimmedRemark.length > 255) {
      throw new HttpError(422, '备注长度不能超过 255 个字符')
    }
    customRemark = trimmedRemark
  }

  let isActive = true
  if (typeof body.is_active === 'boolean') {
    isActive = body.is_active
  }

  return {
    body,
    customName,
    customRemark,
    isActive,
  }
}

/**
 * 将登录获取到的 Bilibili Cookie 加密并写入或更新到当前用户记录。
 * @param {object} options
 * @param {number} options.userId
 * @param {string} options.cookieValue
 * @param {string} options.biliUname
 * @param {number} options.biliMid
 * @param {string} options.customName
 * @param {string | null} options.customRemark
 * @param {boolean} options.isActive
 * @param {string} options.sourceLabel
 */
async function saveEncryptedBilibiliCookie(options) {
  const {
    userId,
    cookieValue,
    biliUname,
    biliMid,
    customName,
    customRemark,
    isActive,
    sourceLabel,
  } = options

  let finalName = customName
  if (!finalName) {
    if (biliUname) {
      finalName = biliUname.slice(0, 64)
    } else if (biliMid > 0) {
      finalName = `B站账号_${biliMid}`
    } else {
      finalName = `${sourceLabel}Cookie`
    }
  }

  let defaultRemark = `通过${sourceLabel}获取`
  if (biliMid > 0) {
    defaultRemark = `${sourceLabel}（UID: ${biliMid}）`
  }

  let finalRemark = defaultRemark
  if (customRemark !== null && customRemark !== '') {
    finalRemark = customRemark
  }

  const ownerUserId = BigInt(userId)
  const encryptedCookie = encryptCookieValue(cookieValue)
  const prisma = getPrisma()

  const existing = await prisma.bilibiliCookie.findUnique({
    where: {
      user_id_name: {
        user_id: ownerUserId,
        name: finalName,
      },
    },
    select: { id: true },
  })

  let action = 'created'
  if (existing) {
    action = 'updated'
  }

  const saved = await prisma.bilibiliCookie.upsert({
    where: {
      user_id_name: {
        user_id: ownerUserId,
        name: finalName,
      },
    },
    create: {
      user_id: ownerUserId,
      name: finalName,
      cookie_value: encryptedCookie,
      remark: finalRemark,
      is_active: isActive,
    },
    update: {
      cookie_value: encryptedCookie,
      remark: finalRemark,
      is_active: isActive,
    },
    select: COOKIE_META_SELECT,
  })

  return {
    action,
    bili_uname: biliUname,
    bili_mid: biliMid,
    cookie: formatCookieMeta(saved),
  }
}

/**
 * @param {import('fastify').FastifyInstance} app
 */
export async function registerCookieRoutes(app) {
  // 查询当前用户的 Bilibili Cookie 列表（仅返回元数据，不暴露 Cookie 内容）
  app.get(
    '/api/bilibili/cookies',
    {
      preHandler: requireAuth,
      schema: {
        tags: ['Bilibili Cookie'],
        summary: '获取 Bilibili Cookie 列表',
        description: '返回当前登录用户保存的 Bilibili Cookie 元数据列表（不返回 Cookie 内容）。',
        security: [{ bearerAuth: [] }],
        querystring: {
          type: 'object',
          properties: {
            is_active: {
              type: 'string',
              description: '按启用状态筛选，可选 true 或 false',
            },
          },
        },
        response: {
          200: {
            type: 'object',
            properties: {
              items: { type: 'array', items: COOKIE_META_SCHEMA },
              total: { type: 'integer' },
            },
          },
          401: ERROR_SCHEMA,
        },
      },
    },
    async (request) => {
      const prisma = getPrisma()
      const userId = BigInt(request.currentUser.id)
      const activeFilter = parseOptionalBooleanFilter(request.query.is_active)

      const where = { user_id: userId }
      if (activeFilter !== null) {
        where.is_active = activeFilter
      }

      const rows = await prisma.bilibiliCookie.findMany({
        where,
        orderBy: [{ updated_at: 'desc' }, { id: 'desc' }],
        select: COOKIE_META_SELECT,
      })

      const items = []
      for (const row of rows) {
        items.push(formatCookieMeta(row))
      }

      return {
        items,
        total: items.length,
      }
    },
  )

  // 查询单条 Bilibili Cookie 元数据（不返回 Cookie 内容）
  app.get(
    '/api/bilibili/cookies/:id',
    {
      preHandler: requireAuth,
      schema: {
        tags: ['Bilibili Cookie'],
        summary: '获取单条 Bilibili Cookie 信息',
        description: '按 ID 获取当前用户的 Bilibili Cookie 元数据（不返回 Cookie 内容）。',
        security: [{ bearerAuth: [] }],
        params: {
          type: 'object',
          properties: {
            id: { type: 'string', description: 'Cookie 记录 ID' },
          },
          required: ['id'],
        },
        response: {
          200: COOKIE_META_SCHEMA,
          401: ERROR_SCHEMA,
          404: ERROR_SCHEMA,
        },
      },
    },
    async (request) => {
      const cookieId = parsePositiveBigIntId(request.params.id, 'id')
      const userId = BigInt(request.currentUser.id)
      const prisma = getPrisma()

      const record = await prisma.bilibiliCookie.findFirst({
        where: {
          id: cookieId,
          user_id: userId,
        },
        select: COOKIE_META_SELECT,
      })

      if (!record) {
        throw new HttpError(404, 'Cookie 记录不存在')
      }

      return formatCookieMeta(record)
    },
  )

  // 生成 Bilibili 官方扫码登录二维码
  app.post(
    '/api/bilibili/cookies/qr/generate',
    {
      preHandler: requireAuth,
      schema: {
        tags: ['Bilibili Cookie'],
        summary: '生成 Bilibili 扫码登录二维码',
        description: '调用 B 站官方 Web 端二维码接口生成扫码登录二维码图片和会话 key。',
        security: [{ bearerAuth: [] }],
        response: {
          200: {
            type: 'object',
            properties: {
              qrcode_key: { type: 'string' },
              qr_image: { type: 'string' },
            },
          },
          401: ERROR_SCHEMA,
          502: ERROR_SCHEMA,
        },
      },
    },
    async (request) => {
      return generateBilibiliQrLoginSession(request.currentUser.id)
    },
  )

  // 轮询 Bilibili 扫码登录状态，确认登录后自动加密保存 Cookie
  app.post(
    '/api/bilibili/cookies/qr/poll',
    {
      preHandler: requireAuth,
      schema: {
        tags: ['Bilibili Cookie'],
        summary: '轮询 Bilibili 扫码登录状态',
        description:
          '根据 qrcode_key 查询扫码状态；手机端确认登录后自动提取 Cookie、校验账号信息并 AES-256-GCM 加密入库。',
        security: [{ bearerAuth: [] }],
        body: {
          type: 'object',
          properties: {
            qrcode_key: { type: 'string', minLength: 1, description: '二维码会话 key' },
            name: { type: 'string', maxLength: 64, description: '可选，自定义名称；留空时自动使用 B 站昵称' },
            remark: { type: 'string', maxLength: 255, description: '可选，备注信息' },
            is_active: { type: 'boolean', default: true, description: '是否启用' },
          },
          required: ['qrcode_key'],
        },
        response: {
          200: {
            type: 'object',
            properties: {
              status: { type: 'string', description: 'waiting | scanned | expired | confirmed' },
              message: { type: 'string' },
              action: { type: 'string', description: 'created 或 updated' },
              bili_uname: { type: 'string' },
              bili_mid: { type: 'integer' },
              cookie: COOKIE_META_SCHEMA,
            },
          },
          401: ERROR_SCHEMA,
          403: ERROR_SCHEMA,
          422: ERROR_SCHEMA,
          502: ERROR_SCHEMA,
        },
      },
    },
    async (request) => {
      const { body, customName, customRemark, isActive } = parseLoginCookieOptions(request.body)

      let qrcodeKey = ''
      if (typeof body.qrcode_key === 'string') {
        qrcodeKey = body.qrcode_key.trim()
      }
      if (!qrcodeKey) {
        throw new HttpError(422, '缺少有效的 qrcode_key')
      }

      const pollResult = await pollBilibiliQrLoginSession(
        request.currentUser.id,
        qrcodeKey,
      )

      if (pollResult.status !== 'confirmed') {
        return {
          status: pollResult.status,
          message: pollResult.message,
        }
      }

      const savedResult = await saveEncryptedBilibiliCookie({
        userId: request.currentUser.id,
        cookieValue: pollResult.cookie_value,
        biliUname: pollResult.uname,
        biliMid: pollResult.mid,
        customName,
        customRemark,
        isActive,
        sourceLabel: '二维码扫码登录',
      })

      return {
        status: 'confirmed',
        action: savedResult.action,
        bili_uname: savedResult.bili_uname,
        bili_mid: savedResult.bili_mid,
        cookie: savedResult.cookie,
      }
    },
  )

  // 通过本机浏览器扫码登录获取并加密保存 Cookie
  app.post(
    '/api/bilibili/cookies/browser-login',
    {
      preHandler: requireAuth,
      schema: {
        tags: ['Bilibili Cookie'],
        summary: '通过本机浏览器登录获取 Cookie',
        description:
          '复用 crawler/login.py 启动本机浏览器打开 Bilibili，每 10 秒轮询登录状态（默认超时 300 秒），登录成功后自动同步保存 bilibili_state.json 并加密写入或更新当前用户的 Cookie 记录。',
        security: [{ bearerAuth: [] }],
        body: {
          type: 'object',
          properties: {
            name: { type: 'string', maxLength: 64, description: '可选，自定义名称；留空时自动使用 B 站昵称' },
            remark: { type: 'string', maxLength: 255, description: '可选，备注信息' },
            is_active: { type: 'boolean', default: true, description: '是否启用' },
            timeout_seconds: { type: 'integer', minimum: 30, maximum: 600, default: 300, description: '等待扫码登录超时秒数' },
          },
        },
        response: {
          200: {
            type: 'object',
            properties: {
              action: { type: 'string', description: 'created 或 updated' },
              bili_uname: { type: 'string' },
              bili_mid: { type: 'integer' },
              cookie: COOKIE_META_SCHEMA,
            },
          },
          400: ERROR_SCHEMA,
          401: ERROR_SCHEMA,
          408: ERROR_SCHEMA,
          409: ERROR_SCHEMA,
          502: ERROR_SCHEMA,
        },
      },
    },
    async (request) => {
      const { body, customName, customRemark, isActive } = parseLoginCookieOptions(request.body)

      let timeoutSeconds = 300
      if (typeof body.timeout_seconds === 'number' && Number.isInteger(body.timeout_seconds)) {
        timeoutSeconds = body.timeout_seconds
      }

      const loginResult = await loginBilibiliInBrowser(
        request.currentUser.id,
        timeoutSeconds,
      )

      const cookieValue = String(loginResult.cookie_value || '').trim()
      if (!cookieValue) {
        throw new HttpError(502, '浏览器登录未返回有效 Cookie')
      }

      const biliUname = String(loginResult.uname || '').trim()
      const biliMid = Number(loginResult.mid || 0)

      return saveEncryptedBilibiliCookie({
        userId: request.currentUser.id,
        cookieValue,
        biliUname,
        biliMid,
        customName,
        customRemark,
        isActive,
        sourceLabel: '浏览器登录',
      })
    },
  )

  // 更新 Bilibili Cookie 元数据（仅支持名称、备注、启用状态）
  app.put(
    '/api/bilibili/cookies/:id',
    {
      preHandler: requireAuth,
      schema: {
        tags: ['Bilibili Cookie'],
        summary: '更新 Bilibili Cookie 元数据',
        description: '更新指定 ID 的 Bilibili Cookie 名称、备注或启用状态（不接受手动修改 Cookie 内容）。',
        security: [{ bearerAuth: [] }],
        params: {
          type: 'object',
          properties: {
            id: { type: 'string', description: 'Cookie 记录 ID' },
          },
          required: ['id'],
        },
        body: {
          type: 'object',
          properties: {
            name: { type: 'string', minLength: 1, maxLength: 64, description: 'Cookie 名称' },
            remark: { type: 'string', maxLength: 255, description: '备注信息' },
            is_active: { type: 'boolean', description: '是否启用' },
          },
        },
        response: {
          200: COOKIE_META_SCHEMA,
          401: ERROR_SCHEMA,
          404: ERROR_SCHEMA,
          409: ERROR_SCHEMA,
          422: ERROR_SCHEMA,
        },
      },
    },
    async (request) => {
      const cookieId = parsePositiveBigIntId(request.params.id, 'id')
      const rawBody = request.body
      if (rawBody && typeof rawBody === 'object' && rawBody.cookie_value !== undefined) {
        throw new HttpError(422, '不支持手动修改 Cookie 内容，请使用浏览器登录获取')
      }
      const updateData = validateCookieUpdatePayload(rawBody)
      const userId = BigInt(request.currentUser.id)
      const prisma = getPrisma()

      const existing = await prisma.bilibiliCookie.findFirst({
        where: {
          id: cookieId,
          user_id: userId,
        },
        select: { id: true },
      })

      if (!existing) {
        throw new HttpError(404, 'Cookie 记录不存在')
      }

      let updated
      try {
        updated = await prisma.bilibiliCookie.update({
          where: { id: cookieId },
          data: updateData,
          select: COOKIE_META_SELECT,
        })
      } catch (error) {
        if (error && error.code === 'P2002') {
          throw new HttpError(409, 'Cookie 名称已存在')
        }
        throw error
      }

      return formatCookieMeta(updated)
    },
  )

  // 删除 Bilibili Cookie
  app.delete(
    '/api/bilibili/cookies/:id',
    {
      preHandler: requireAuth,
      schema: {
        tags: ['Bilibili Cookie'],
        summary: '删除 Bilibili Cookie',
        description: '按 ID 删除当前用户的 Bilibili Cookie 记录。',
        security: [{ bearerAuth: [] }],
        params: {
          type: 'object',
          properties: {
            id: { type: 'string', description: 'Cookie 记录 ID' },
          },
          required: ['id'],
        },
        response: {
          200: {
            type: 'object',
            properties: {
              message: { type: 'string' },
            },
          },
          401: ERROR_SCHEMA,
          404: ERROR_SCHEMA,
        },
      },
    },
    async (request) => {
      const cookieId = parsePositiveBigIntId(request.params.id, 'id')
      const userId = BigInt(request.currentUser.id)
      const prisma = getPrisma()

      const deleted = await prisma.bilibiliCookie.deleteMany({
        where: {
          id: cookieId,
          user_id: userId,
        },
      })

      if (deleted.count === 0) {
        throw new HttpError(404, 'Cookie 记录不存在')
      }

      return { message: '已删除 Cookie' }
    },
  )
}
