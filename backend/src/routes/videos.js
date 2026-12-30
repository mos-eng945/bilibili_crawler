/**
 * 视频列表、详情、评论、弹幕、字幕、分析与按需采集路由。
 */

import { Prisma } from '@prisma/client'
import { getPrisma } from '../db.js'
import { HttpError } from '../errors.js'
import { getOptionalUserId, requireAuth } from '../plugins/auth.js'
import { cancelVideoCrawl } from '../services/crawlTaskControl.js'
import {
  analyzeVideo,
  crawlAllParts,
  crawlSinglePart,
  getAllDanmakuData,
  getAnalysisData,
  getCommentsData,
  getFullVideo,
  getPagedDanmakuData,
  getSubtitlesData,
  getVideoDetailData,
  parseKeywordTokens,
  roundNumber,
  triggerBackgroundContentCrawl,
} from '../services/videoService.js'
import {
  parseDanmakuSortBy,
  parseIntQuery,
  parseOptionalNonNegativeInt,
  validateBvid,
} from '../validators.js'

const VIDEO_COUNT_CACHE_TTL_MS = 15 * 1000
/** @type {Map<string, { expiresAt: number, total: number }>} */
const videoCountCache = new Map()

function invalidateVideoCountCache() {
  videoCountCache.clear()
}

/**
 * 在数据库层直接完成分类筛选、关键词过滤、排序与分页，避免全表加载到应用内存。
 * @param {string | null} categoryId
 * @param {number} page
 * @param {number} pageSize
 * @param {string} sortBy
 * @param {string} [keyword]
 */
async function queryVideosForListing(categoryId, page, pageSize, sortBy, keyword = '') {
  const prisma = getPrisma()
  const tokens = parseKeywordTokens(keyword)

  const whereParts = []
  if (categoryId) {
    whereParts.push(
      Prisma.sql`EXISTS (SELECT 1 FROM video_categories vc WHERE vc.bvid = v.bvid AND vc.category_id = ${categoryId})`,
    )
  }
  for (const token of tokens) {
    const pattern = `%${token}%`
    whereParts.push(
      Prisma.sql`(v.bvid LIKE ${pattern} OR v.title LIKE ${pattern} OR COALESCE(u.up_name, '') LIKE ${pattern})`,
    )
  }

  let whereSql = Prisma.empty
  if (whereParts.length > 0) {
    whereSql = Prisma.sql`WHERE ${Prisma.join(whereParts, ' AND ')}`
  }

  let orderBySql = Prisma.sql`(0.4 * COALESCE(s.popularity, 0) + 0.3 * COALESCE(s.sentiment, 0) + 0.3 * COALESCE(s.comment_quality, 0)) DESC, v.bvid ASC`
  if (sortBy === 'view') {
    orderBySql = Prisma.sql`v.view_count DESC, v.bvid ASC`
  } else if (sortBy === 'time') {
    orderBySql = Prisma.sql`v.published_at DESC, v.bvid ASC`
  } else if (sortBy === 'popularity') {
    orderBySql = Prisma.sql`COALESCE(s.popularity, 0) DESC, v.bvid ASC`
  }

  const offset = (page - 1) * pageSize
  const safeLimit = Math.max(1, Number(pageSize))
  const safeOffset = Math.max(0, Number(offset))

  const countQuery = Prisma.sql`
    SELECT COUNT(*) AS total
    FROM videos v
    LEFT JOIN up_info u ON u.mid = v.mid
    ${whereSql}
  `
  const listQuery = Prisma.sql`
    SELECT
      v.bvid,
      v.title,
      v.cover_url,
      v.view_count,
      u.up_name,
      (0.4 * COALESCE(s.popularity, 0) + 0.3 * COALESCE(s.sentiment, 0) + 0.3 * COALESCE(s.comment_quality, 0)) AS score
    FROM videos v
    LEFT JOIN up_info u ON u.mid = v.mid
    LEFT JOIN video_scores s ON s.bvid = v.bvid
    ${whereSql}
    ORDER BY ${orderBySql}
    LIMIT ${safeLimit} OFFSET ${safeOffset}
  `

  const useCountCache = tokens.length === 0
  const cacheKey = categoryId || '__all__'
  const now = Date.now()
  let cachedCount = null
  if (useCountCache) {
    cachedCount = videoCountCache.get(cacheKey)
  }

  let total = 0
  let rows
  if (cachedCount && cachedCount.expiresAt > now) {
    total = cachedCount.total
    rows = await prisma.$queryRaw(listQuery)
  } else {
    const [countRows, listRows] = await Promise.all([
      prisma.$queryRaw(countQuery),
      prisma.$queryRaw(listQuery),
    ])
    total = Number(countRows[0].total || 0)
    rows = listRows
    if (useCountCache) {
      videoCountCache.set(cacheKey, {
        expiresAt: now + VIDEO_COUNT_CACHE_TTL_MS,
        total,
      })
    }
  }
  const videos = []
  if (Array.isArray(rows)) {
    for (const row of rows) {
      videos.push({
        bvid: row.bvid,
        title: row.title || '',
        up_name: row.up_name || '',
        cover_url: row.cover_url || '',
        view_count: Number(row.view_count || 0),
        score: roundNumber(Number(row.score || 0), 4),
      })
    }
  }

  return {
    total,
    page,
    page_size: pageSize,
    videos,
  }
}

/**
 * @param {import('fastify').FastifyInstance} app
 */
export async function registerVideoRoutes(app) {
  // 获取分类视频列表（SQL 下推分页）
  app.get(
    '/api/videos',
    {
      schema: {
        tags: ['视频查询'],
        summary: '获取视频列表',
        description: '按分类、排序方式和分页参数返回视频列表。',
        querystring: {
          type: 'object',
          additionalProperties: true,
          properties: {
            category_id: { type: 'string', description: '可选，分类 ID' },
            keyword: { type: 'string', description: '可选，按标题、BV 号或 UP 主名称过滤' },
            page: { type: 'string', description: '页码（默认 1）', example: '1' },
            page_size: { type: 'string', description: '每页数量（1-100，默认 20）', example: '20' },
            sort_by: { type: 'string', description: '排序方式：score | view | time | popularity', example: 'score' },
          },
        },
      },
    },
    async (request) => {
    const query = request.query || {}
    let categoryId = null
    if (typeof query.category_id === 'string' && query.category_id.trim()) {
      categoryId = query.category_id.trim()
    }

    let keyword = ''
    if (typeof query.keyword === 'string') {
      keyword = query.keyword.trim()
    }

    const page = parseIntQuery(query.page, 1, 1, null, 'page')
    const pageSize = parseIntQuery(query.page_size, 20, 1, 100, 'page_size')
    let sortBy = 'score'
    if (typeof query.sort_by === 'string' && query.sort_by.trim()) {
      sortBy = query.sort_by.trim()
    }

    return queryVideosForListing(categoryId, page, pageSize, sortBy, keyword)
  })

  // 获取单个视频详情
  app.get(
    '/api/videos/:bvid',
    {
      schema: {
        tags: ['视频查询'],
        summary: '获取单个视频详情',
        params: {
          type: 'object',
          properties: {
            bvid: { type: 'string', description: '视频 BV 号', example: 'BV1xx411c7mD' },
          },
        },
      },
    },
    async (request) => {
    const bvid = String(request.params.bvid || '')
    const detail = await getVideoDetailData(bvid)
    if (!detail) {
      throw new HttpError(404, '视频不存在')
    }
    return detail
  })

  // 获取视频评论（rpid 游标分页）
  app.get(
    '/api/videos/:bvid/comments',
    {
      schema: {
        tags: ['视频查询'],
        summary: '获取视频一级评论',
        description: '按 rpid 游标分页返回指定视频的一级评论。',
        params: {
          type: 'object',
          properties: {
            bvid: { type: 'string', description: '视频 BV 号', example: 'BV1xx411c7mD' },
          },
        },
        querystring: {
          type: 'object',
          additionalProperties: true,
          properties: {
            cursor: { type: 'string', description: '分页游标（默认 0）', example: '0' },
            limit: { type: 'string', description: '返回条数（1-100，默认 20）', example: '20' },
            keyword: { type: 'string', description: '可选，按评论内容、用户名、IP 属地或图片地址过滤' },
          },
        },
      },
    },
    async (request) => {
    const bvid = String(request.params.bvid || '')
    const query = request.query || {}
    const cursor = parseIntQuery(query.cursor, 0, 0, null, 'cursor')
    const limit = parseIntQuery(query.limit, 20, 1, 100, 'limit')
    let keyword = ''
    if (typeof query.keyword === 'string') {
      keyword = query.keyword.trim()
    }
    return getCommentsData(bvid, cursor, limit, keyword)
  })

  // 获取视频弹幕（按分 P CID 和排序方式分页）
  app.get(
    '/api/videos/:bvid/danmaku',
    {
      schema: {
        tags: ['视频查询'],
        summary: '获取视频弹幕',
        description: '支持按分 P CID 与时间/权重排序分页返回弹幕。',
        params: {
          type: 'object',
          properties: {
            bvid: { type: 'string', description: '视频 BV 号', example: 'BV1xx411c7mD' },
          },
        },
        querystring: {
          type: 'object',
          additionalProperties: true,
          properties: {
            cursor: { type: 'string', description: '分页游标（默认 0）', example: '0' },
            limit: { type: 'string', description: '返回条数（1-200，默认 50）', example: '50' },
            cid: { type: 'string', description: '可选，分 P CID' },
            sort_by: { type: 'string', description: '排序方式：time | weight', example: 'time' },
            keyword: { type: 'string', description: '可选，按弹幕内容或时间过滤' },
          },
        },
      },
    },
    async (request) => {
    const bvid = String(request.params.bvid || '')
    const query = request.query || {}
    const cursor = parseIntQuery(query.cursor, 0, 0, null, 'cursor')
    const limit = parseIntQuery(query.limit, 50, 1, 200, 'limit')
    const cid = parseOptionalNonNegativeInt(query.cid, 'cid')
    const sortBy = parseDanmakuSortBy(query.sort_by)
    let keyword = ''
    if (typeof query.keyword === 'string') {
      keyword = query.keyword.trim()
    }
    return getPagedDanmakuData(bvid, cursor, limit, cid, sortBy, keyword)
  })

  // 获取视频字幕
  app.get(
    '/api/videos/:bvid/subtitles',
    {
      schema: {
        tags: ['视频查询'],
        summary: '获取视频字幕',
        params: {
          type: 'object',
          properties: {
            bvid: { type: 'string', description: '视频 BV 号', example: 'BV1xx411c7mD' },
          },
        },
      },
    },
    async (request) => {
    const bvid = String(request.params.bvid || '')
    return getSubtitlesData(bvid)
  })

  // 获取视频分析结果
  app.get(
    '/api/videos/:bvid/analysis',
    {
      schema: {
        tags: ['视频分析'],
        summary: '获取视频分析结果',
        description: '只读查询已生成的视频分析评分、关键词与分类结果。',
        params: {
          type: 'object',
          properties: {
            bvid: { type: 'string', description: '视频 BV 号', example: 'BV1xx411c7mD' },
          },
        },
      },
    },
    async (request) => {
    const bvid = String(request.params.bvid || '')
    const analysis = await getAnalysisData(bvid)
    if (!analysis) {
      throw new HttpError(404, '视频分析数据不存在')
    }
    return analysis
  })

  // 基于数据库已有数据执行或重算视频分析（不触发爬虫，不需要 Bilibili Cookie，需登录态）
  app.post(
    '/api/videos/:bvid/analysis',
    {
      preHandler: requireAuth,
      schema: {
        tags: ['视频分析'],
        summary: '执行或重算视频分析',
        description: '基于数据库已采集的视频、评论、弹幕与字幕执行 NLP 分析与评分计算并写入分析表，不发起外部爬取，无需 Bilibili Cookie。',
        security: [{ bearerAuth: [] }],
        params: {
          type: 'object',
          properties: {
            bvid: { type: 'string', description: '视频 BV 号', example: 'BV1xx411c7mD' },
          },
        },
        querystring: {
          type: 'object',
          additionalProperties: true,
          properties: {
            query: { type: 'string', description: '可选，用于计算匹配度分的查询词' },
          },
        },
      },
    },
    async (request) => {
      const queryObj = request.query || {}
      let searchQuery = null
      if (queryObj.query !== undefined && queryObj.query !== null && queryObj.query !== '') {
        if (
          typeof queryObj.query !== 'string' ||
          queryObj.query.length < 1 ||
          queryObj.query.length > 200
        ) {
          throw new HttpError(422, 'query 长度必须为 1 到 200 个字符')
        }
        searchQuery = queryObj.query
      }

      const { bvid, analysis } = await analyzeVideo(
        request.params.bvid,
        searchQuery,
        request.currentUser.id,
      )
      return {
        message: '视频分析完成',
        bvid,
        analysis,
      }
    },
  )

  // 获取单个视频完整数据（纯只读查询，不触发爬虫）
  app.get(
    '/api/videos/:bvid/full',
    {
      schema: {
        tags: ['视频查询'],
        summary: '获取视频完整数据（只读）',
        description: '只读获取单视频详情、评论、弹幕、字幕与已有分析结果，不触发外部爬取。',
        params: {
          type: 'object',
          properties: {
            bvid: { type: 'string', description: '视频 BV 号', example: 'BV1xx411c7mD' },
          },
        },
        querystring: {
          type: 'object',
          additionalProperties: true,
          properties: {
            query: { type: 'string', description: '可选，用于计算相关度的查询词' },
          },
        },
      },
    },
    async (request) => {
    const bvid = String(request.params.bvid || '')
    const queryObj = request.query || {}
    let searchQuery = null

    if (queryObj.query !== undefined && queryObj.query !== null && queryObj.query !== '') {
      if (
        typeof queryObj.query !== 'string' ||
        queryObj.query.length < 1 ||
        queryObj.query.length > 200
      ) {
        throw new HttpError(422, 'query 长度必须为 1 到 200 个字符')
      }
      searchQuery = queryObj.query
    }

    return getFullVideo(bvid, searchQuery)
  })

  // 停止单个视频分析任务（需登录，且仅允许停止自己发起的任务）
  app.post(
    '/api/videos/:bvid/analysis/stop',
    {
      preHandler: requireAuth,
      schema: {
        tags: ['视频分析'],
        summary: '停止视频分析任务',
        description: '取消指定 BV 号正在执行的视频分析或采集任务（仅允许任务发起人停止）。',
        security: [{ bearerAuth: [] }],
        params: {
          type: 'object',
          properties: {
            bvid: { type: 'string', description: '视频 BV 号', example: 'BV1xx411c7mD' },
          },
        },
      },
    },
    async (request) => {
    const normalized = validateBvid(request.params.bvid)
    const stopped = cancelVideoCrawl(normalized, request.currentUser.id)
    let message = '当前没有正在运行的分析任务'
    if (stopped) {
      message = '已发送停止指令'
    }

    return {
      message,
      bvid: normalized,
      stopped,
    }
  })

  // 停止单个视频采集任务（需登录，且仅允许停止自己发起的任务）
  app.post(
    '/api/videos/:bvid/crawl/stop',
    {
      preHandler: requireAuth,
      schema: {
        tags: ['视频采集'],
        summary: '停止视频采集任务',
        description: '终止指定 BV 号正在运行的 Bilibili 爬虫子进程（仅允许任务发起人停止）。',
        security: [{ bearerAuth: [] }],
        params: {
          type: 'object',
          properties: {
            bvid: { type: 'string', description: '视频 BV 号', example: 'BV1xx411c7mD' },
          },
        },
      },
    },
    async (request) => {
      const normalized = validateBvid(request.params.bvid)
      const stopped = cancelVideoCrawl(normalized, request.currentUser.id)
      let message = '当前没有正在运行的采集任务'
      if (stopped) {
        message = '已发送停止采集指令'
      }

      return {
        message,
        bvid: normalized,
        stopped,
      }
    },
  )

  // 一次性采集单个视频的全部原始信息（基础信息、评论、弹幕、字幕），不触发分析
  app.post(
    '/api/videos/:bvid/crawl',
    {
      schema: {
        tags: ['视频采集'],
        summary: '采集视频全部原始信息',
        description: '使用当前用户启用的 Bilibili Cookie 一次性采集视频基础信息、一级评论、弹幕与字幕并入库（不自动执行分析）。',
        security: [{ bearerAuth: [] }],
        params: {
          type: 'object',
          properties: {
            bvid: { type: 'string', description: '视频 BV 号', example: 'BV1xx411c7mD' },
          },
        },
      },
    },
    async (request) => {
      const userId = await getOptionalUserId(request)
      const { bvid, persisted } = await crawlAllParts(request.params.bvid, userId)
      invalidateVideoCountCache()
      return {
        message: '视频全部信息采集完成',
        bvid,
        persisted,
      }
    },
  )

  // 采集单个视频信息并入库（可选 async_rest=true 时后台异步补采评论、弹幕与字幕）
  app.post(
    '/api/videos/:bvid/crawl/info',
    {
      schema: {
        tags: ['视频采集'],
        summary: '采集视频基础信息',
        description: '快速采集视频基础信息并入库；传入 async_rest=true 时在返回后后台异步采集评论、弹幕与字幕。',
        security: [{ bearerAuth: [] }],
        params: {
          type: 'object',
          properties: {
            bvid: { type: 'string', description: '视频 BV 号', example: 'BV1xx411c7mD' },
          },
        },
        querystring: {
          type: 'object',
          additionalProperties: true,
          properties: {
            async_rest: { type: 'string', description: '可选，传 true 时后台异步采集评论/弹幕/字幕' },
          },
        },
      },
    },
    async (request) => {
    const userId = await getOptionalUserId(request)
    const { bvid, persisted } = await crawlSinglePart(request.params.bvid, 'info', userId)
    invalidateVideoCountCache()
    const video = await getVideoDetailData(bvid)

    const queryObj = request.query || {}
    let backgroundCrawlStarted = false
    if (queryObj.async_rest === 'true' || queryObj.async_rest === '1') {
      triggerBackgroundContentCrawl(bvid, userId)
      backgroundCrawlStarted = true
    }

    return {
      message: '视频信息采集完成',
      bvid,
      persisted,
      video,
      background_crawl_started: backgroundCrawlStarted,
    }
  })

  // 采集单个视频评论并入库
  app.post(
    '/api/videos/:bvid/crawl/comments',
    {
      schema: {
        tags: ['视频采集'],
        summary: '采集视频一级评论',
        security: [{ bearerAuth: [] }],
        params: {
          type: 'object',
          properties: {
            bvid: { type: 'string', description: '视频 BV 号', example: 'BV1xx411c7mD' },
          },
        },
      },
    },
    async (request) => {
    const userId = await getOptionalUserId(request)
    const { bvid, persisted } = await crawlSinglePart(
      request.params.bvid,
      'comments',
      userId,
    )
    const data = await getCommentsData(bvid, 0, null)
    return {
      message: '视频评论采集完成',
      bvid,
      persisted,
      total: data.items.length,
      items: data.items,
    }
  })

  // 采集单个视频弹幕并入库
  app.post(
    '/api/videos/:bvid/crawl/danmaku',
    {
      schema: {
        tags: ['视频采集'],
        summary: '采集视频弹幕',
        security: [{ bearerAuth: [] }],
        params: {
          type: 'object',
          properties: {
            bvid: { type: 'string', description: '视频 BV 号', example: 'BV1xx411c7mD' },
          },
        },
      },
    },
    async (request) => {
    const userId = await getOptionalUserId(request)
    const { bvid, persisted } = await crawlSinglePart(
      request.params.bvid,
      'danmaku',
      userId,
    )
    const data = await getAllDanmakuData(bvid)
    return {
      message: '视频弹幕采集完成',
      bvid,
      persisted,
      total: data.items.length,
      items: data.items,
    }
  })

  // 采集单个视频字幕并入库
  app.post(
    '/api/videos/:bvid/crawl/subtitles',
    {
      schema: {
        tags: ['视频采集'],
        summary: '采集视频字幕',
        security: [{ bearerAuth: [] }],
        params: {
          type: 'object',
          properties: {
            bvid: { type: 'string', description: '视频 BV 号', example: 'BV1xx411c7mD' },
          },
        },
      },
    },
    async (request) => {
    const userId = await getOptionalUserId(request)
    const { bvid, persisted } = await crawlSinglePart(
      request.params.bvid,
      'subtitles',
      userId,
    )
    const data = await getSubtitlesData(bvid)
    return {
      message: '视频字幕采集完成',
      bvid,
      persisted,
      total: data.items.length,
      items: data.items,
    }
  })
}
