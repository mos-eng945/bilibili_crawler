/**
 * 视频列表、详情、评论、弹幕、字幕、分析与按需采集路由。
 */

import { getPrisma } from '../db.js'
import { HttpError } from '../errors.js'
import { cancelVideoCrawl } from '../services/pythonBridge.js'
import {
  crawlSinglePart,
  getAllDanmakuData,
  getAnalysisData,
  getCommentsData,
  getFullVideo,
  getPagedDanmakuData,
  getSubtitlesData,
  getVideoDetailData,
  roundNumber,
} from '../services/videoService.js'
import {
  parseDanmakuSortBy,
  parseIntQuery,
  parseOptionalNonNegativeInt,
  validateBvid,
} from '../validators.js'

/**
 * 在数据库层直接完成分类筛选、排序与分页，避免全表加载到应用内存。
 * @param {string | null} categoryId
 * @param {number} page
 * @param {number} pageSize
 * @param {string} sortBy
 */
async function queryVideosForListing(categoryId, page, pageSize, sortBy) {
  const prisma = getPrisma()
  const whereClauses = []
  const params = []

  if (categoryId) {
    whereClauses.push(
      'EXISTS (SELECT 1 FROM video_categories vc WHERE vc.bvid = v.bvid AND vc.category_id = ?)',
    )
    params.push(categoryId)
  }

  let whereSql = ''
  if (whereClauses.length > 0) {
    whereSql = `WHERE ${whereClauses.join(' AND ')}`
  }

  const scoreExpr =
    '(0.4 * COALESCE(s.popularity, 0) + 0.3 * COALESCE(s.sentiment, 0) + 0.3 * COALESCE(s.comment_quality, 0))'

  let orderBySql = `${scoreExpr} DESC, v.bvid ASC`
  if (sortBy === 'view') {
    orderBySql = 'v.view_count DESC, v.bvid ASC'
  } else if (sortBy === 'time') {
    orderBySql = 'v.published_at DESC, v.bvid ASC'
  } else if (sortBy === 'popularity') {
    orderBySql = 'COALESCE(s.popularity, 0) DESC, v.bvid ASC'
  }

  const offset = (page - 1) * pageSize
  const safeLimit = Math.max(1, Number(pageSize))
  const safeOffset = Math.max(0, Number(offset))

  const countSql = `SELECT COUNT(*) AS total FROM videos v ${whereSql}`
  const listSql = `SELECT
      v.bvid,
      v.title,
      v.cover_url,
      v.view_count,
      u.up_name,
      ${scoreExpr} AS score
    FROM videos v
    LEFT JOIN up_info u ON u.mid = v.mid
    LEFT JOIN video_scores s ON s.bvid = v.bvid
    ${whereSql}
    ORDER BY ${orderBySql}
    LIMIT ${safeLimit} OFFSET ${safeOffset}`

  const [countRows, rows] = await Promise.all([
    prisma.$queryRawUnsafe(countSql, ...params),
    prisma.$queryRawUnsafe(listSql, ...params),
  ])

  const total = Number(countRows[0].total || 0)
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
  app.get('/api/videos', async (request) => {
    const query = request.query || {}
    let categoryId = null
    if (typeof query.category_id === 'string' && query.category_id.trim()) {
      categoryId = query.category_id.trim()
    }

    const page = parseIntQuery(query.page, 1, 1, null, 'page')
    const pageSize = parseIntQuery(query.page_size, 20, 1, 100, 'page_size')
    let sortBy = 'score'
    if (typeof query.sort_by === 'string' && query.sort_by.trim()) {
      sortBy = query.sort_by.trim()
    }

    return queryVideosForListing(categoryId, page, pageSize, sortBy)
  })

  // 获取单个视频详情
  app.get('/api/videos/:bvid', async (request) => {
    const bvid = String(request.params.bvid || '')
    const detail = await getVideoDetailData(bvid)
    if (!detail) {
      throw new HttpError(404, '视频不存在')
    }
    return detail
  })

  // 获取视频评论（rpid 游标分页）
  app.get('/api/videos/:bvid/comments', async (request) => {
    const bvid = String(request.params.bvid || '')
    const query = request.query || {}
    const cursor = parseIntQuery(query.cursor, 0, 0, null, 'cursor')
    const limit = parseIntQuery(query.limit, 20, 1, 100, 'limit')
    return getCommentsData(bvid, cursor, limit)
  })

  // 获取视频弹幕（按分 P CID 和排序方式分页）
  app.get('/api/videos/:bvid/danmaku', async (request) => {
    const bvid = String(request.params.bvid || '')
    const query = request.query || {}
    const cursor = parseIntQuery(query.cursor, 0, 0, null, 'cursor')
    const limit = parseIntQuery(query.limit, 50, 1, 200, 'limit')
    const cid = parseOptionalNonNegativeInt(query.cid, 'cid')
    const sortBy = parseDanmakuSortBy(query.sort_by)
    return getPagedDanmakuData(bvid, cursor, limit, cid, sortBy)
  })

  // 获取视频字幕
  app.get('/api/videos/:bvid/subtitles', async (request) => {
    const bvid = String(request.params.bvid || '')
    return getSubtitlesData(bvid)
  })

  // 获取视频分析结果
  app.get('/api/videos/:bvid/analysis', async (request) => {
    const bvid = String(request.params.bvid || '')
    const analysis = await getAnalysisData(bvid)
    if (!analysis) {
      throw new HttpError(404, '视频分析数据不存在')
    }
    return analysis
  })

  // 获取单个视频完整数据并按需采集分析
  app.get('/api/videos/:bvid/full', async (request) => {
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

  // 停止单个视频分析任务
  app.post('/api/videos/:bvid/analysis/stop', async (request) => {
    const normalized = validateBvid(request.params.bvid)
    const stopped = cancelVideoCrawl(normalized)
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

  // 采集单个视频信息并入库
  app.post('/api/videos/:bvid/crawl/info', async (request) => {
    const { bvid, persisted } = await crawlSinglePart(request.params.bvid, 'info')
    const video = await getVideoDetailData(bvid)
    return {
      message: '视频信息采集完成',
      bvid,
      persisted,
      video,
    }
  })

  // 采集单个视频评论并入库
  app.post('/api/videos/:bvid/crawl/comments', async (request) => {
    const { bvid, persisted } = await crawlSinglePart(
      request.params.bvid,
      'comments',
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
  app.post('/api/videos/:bvid/crawl/danmaku', async (request) => {
    const { bvid, persisted } = await crawlSinglePart(
      request.params.bvid,
      'danmaku',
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
  app.post('/api/videos/:bvid/crawl/subtitles', async (request) => {
    const { bvid, persisted } = await crawlSinglePart(
      request.params.bvid,
      'subtitles',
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
