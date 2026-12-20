/**
 * 单视频查询、按需采集、入库与分析编排服务。
 */

import { getPool, serializeRow } from '../db.js'
import { HttpError } from '../errors.js'
import { validateBvid } from '../validators.js'
import {
  analyzeVideoInPython,
  clearCancelToken,
  computeRelevanceInPython,
  crawlVideo,
  persistCrawlResult,
  raiseIfCancelled,
  resetCancelToken,
  videoCancelKey,
} from './pythonBridge.js'

const RAW_PARTS = ['info', 'comments', 'danmaku', 'subtitles']
/** @type {Map<string, Promise<unknown>>} */
const videoLockChains = new Map()

/**
 * 同一 BV 号的采集与分析任务按到达顺序串行执行，避免重复抓取。
 * @template T
 * @param {string} bvid
 * @param {() => Promise<T>} task
 * @returns {Promise<T>}
 */
export async function withVideoLock(bvid, task) {
  const previous = videoLockChains.get(bvid) || Promise.resolve()

  let releaseCurrent
  const currentDone = new Promise((resolve) => {
    releaseCurrent = resolve
  })

  const chained = previous.then(() => currentDone)
  videoLockChains.set(bvid, chained)

  await previous
  try {
    return await task()
  } finally {
    releaseCurrent()
    if (videoLockChains.get(bvid) === chained) {
      videoLockChains.delete(bvid)
    }
  }
}

/**
 * 按项目热度公式计算单个视频的基础热度分（0 到 1）。
 * 与 Python database_analysis.normalize_popularity 保持一致。
 * @param {number} viewCount
 * @param {number} likeCount
 * @param {number} favoriteCount
 * @param {number} danmakuCount
 * @returns {number}
 */
export function calculatePopularity(viewCount, likeCount, favoriteCount, danmakuCount) {
  const view = Math.max(0, Number.parseInt(String(viewCount || 0), 10) || 0)
  const like = Math.max(0, Number.parseInt(String(likeCount || 0), 10) || 0)
  const favorite = Math.max(0, Number.parseInt(String(favoriteCount || 0), 10) || 0)
  const danmaku = Math.max(0, Number.parseInt(String(danmakuCount || 0), 10) || 0)

  const viewScore = Math.min(Math.log10(view + 1) / 6.0, 1.0) * 100
  let likeRate = 0
  let favoriteRate = 0
  if (view > 0) {
    likeRate = like / view
    favoriteRate = favorite / view
  }

  const likeScore = Math.min(likeRate * 40, 1.0) * 100
  const favoriteScore = Math.min(favoriteRate * 20, 1.0) * 100
  const danmakuScore = Math.min(Math.log10(danmaku + 1) / 4.0, 1.0) * 100

  return (
    0.4 * viewScore +
    0.25 * likeScore +
    0.2 * favoriteScore +
    0.15 * danmakuScore
  ) / 100.0
}

/**
 * 把数字四舍五入到指定小数位。
 * @param {number} value
 * @param {number} digits
 * @returns {number}
 */
export function roundNumber(value, digits) {
  const factor = Math.pow(10, digits)
  return Math.round(Number(value || 0) * factor) / factor
}

/**
 * 查询单个视频基础信息、UP 主名称和标签（JOIN 合并 + 并行查询减少 RTT）。
 * @param {string} bvid
 */
export async function getVideoDetailData(bvid) {
  const db = getPool()
  const [[videoRows], [tagRows]] = await Promise.all([
    db.execute(
      `SELECT v.*, COALESCE(u.up_name, '') AS up_name
       FROM videos v
       LEFT JOIN up_info u ON u.mid = v.mid
       WHERE v.bvid = ?
       LIMIT 1`,
      [bvid],
    ),
    db.execute('SELECT tag FROM video_tags WHERE bvid = ?', [bvid]),
  ])

  if (!Array.isArray(videoRows) || videoRows.length === 0) {
    return null
  }

  const video = serializeRow(videoRows[0])
  const tags = []
  if (Array.isArray(tagRows)) {
    for (const row of tagRows) {
      tags.push(row.tag)
    }
  }

  video.up_name = video.up_name || ''
  video.tags = tags
  return video
}

/**
 * 按 rpid 游标分页读取视频评论；limit 为 null 时返回全部评论。
 * @param {string} bvid
 * @param {number} cursor
 * @param {number | null} limit
 */
export async function getCommentsData(bvid, cursor = 0, limit = 20) {
  const db = getPool()
  let rows
  if (limit === null) {
    const [result] = await db.execute(
      'SELECT * FROM comments WHERE bvid = ? AND rpid > ? ORDER BY rpid ASC',
      [bvid, cursor],
    )
    rows = result
  } else {
    const safeLimit = Math.max(1, Number(limit))
    const [result] = await db.execute(
      `SELECT * FROM comments WHERE bvid = ? AND rpid > ? ORDER BY rpid ASC LIMIT ${safeLimit}`,
      [bvid, cursor],
    )
    rows = result
  }

  const items = []
  if (Array.isArray(rows)) {
    for (const row of rows) {
      items.push(serializeRow(row))
    }
  }

  let nextCursor = null
  if (limit !== null && items.length === limit && items.length > 0) {
    nextCursor = items[items.length - 1].rpid
  }

  return { items, next_cursor: nextCursor }
}

/**
 * 读取视频全部弹幕（用于 full 接口与 crawl/danmaku 接口）。
 * @param {string} bvid
 */
export async function getAllDanmakuData(bvid) {
  const db = getPool()
  const [rows] = await db.execute(
    `SELECT * FROM danmaku
     WHERE bvid = ?
     ORDER BY cid ASC, time_text ASC, weight DESC, id ASC`,
    [bvid],
  )

  const items = []
  if (Array.isArray(rows)) {
    for (const row of rows) {
      items.push(serializeRow(row))
    }
  }

  return { items, next_cursor: null }
}

/**
 * 按分 P CID 与排序方式分页读取视频弹幕。
 * @param {string} bvid
 * @param {number} cursor
 * @param {number} limit
 * @param {number | null} cid
 * @param {'time' | 'weight'} sortBy
 */
export async function getPagedDanmakuData(bvid, cursor, limit, cid, sortBy) {
  const db = getPool()

  const [cidRows] = await db.execute(
    'SELECT DISTINCT cid FROM danmaku WHERE bvid = ? ORDER BY cid ASC',
    [bvid],
  )
  const cids = []
  if (Array.isArray(cidRows)) {
    for (const row of cidRows) {
      cids.push(Number(row.cid || 0))
    }
  }

  const whereClauses = ['bvid = ?']
  const params = [bvid]
  if (cid !== null) {
    whereClauses.push('cid = ?')
    params.push(cid)
  }

  let orderBySql = 'cid ASC, time_text ASC, weight DESC, id ASC'
  if (sortBy === 'weight') {
    orderBySql = 'cid ASC, weight DESC, time_text ASC, id ASC'
  }

  const safeOffset = Math.max(0, Number(cursor))
  const safeLimitPlusOne = Math.max(1, Number(limit)) + 1

  const [rows] = await db.execute(
    `SELECT * FROM danmaku
     WHERE ${whereClauses.join(' AND ')}
     ORDER BY ${orderBySql}
     LIMIT ${safeLimitPlusOne} OFFSET ${safeOffset}`,
    params,
  )

  let hasMore = false
  let sliceRows = []
  if (Array.isArray(rows)) {
    if (rows.length > limit) {
      hasMore = true
      sliceRows = rows.slice(0, limit)
    } else {
      sliceRows = rows
    }
  }

  const items = []
  for (const row of sliceRows) {
    items.push(serializeRow(row))
  }

  let nextCursor = null
  if (hasMore) {
    nextCursor = cursor + limit
  }

  return {
    items,
    next_cursor: nextCursor,
    cids,
  }
}

/**
 * 读取视频全部字幕分段。
 * @param {string} bvid
 */
export async function getSubtitlesData(bvid) {
  const db = getPool()
  const [rows] = await db.execute(
    `SELECT * FROM subtitles
     WHERE bvid = ?
     ORDER BY cid ASC, page ASC, start_time ASC`,
    [bvid],
  )

  const items = []
  if (Array.isArray(rows)) {
    for (const row of rows) {
      const serialized = serializeRow(row)
      // DECIMAL 字段在 mysql2 中可能以字符串返回，统一转为数字以与原接口一致
      if (serialized.start_time !== null && serialized.start_time !== undefined) {
        serialized.start_time = Number(serialized.start_time)
      }
      if (serialized.end_time !== null && serialized.end_time !== undefined) {
        serialized.end_time = Number(serialized.end_time)
      }
      items.push(serialized)
    }
  }

  return { items }
}

/**
 * 读取 video_scores 中已经计算完成的分析结果。
 * @param {string} bvid
 */
export async function getAnalysisData(bvid) {
  const db = getPool()
  const [rows] = await db.execute(
    'SELECT * FROM video_scores WHERE bvid = ? LIMIT 1',
    [bvid],
  )

  if (!Array.isArray(rows) || rows.length === 0) {
    return null
  }

  const row = rows[0]
  return {
    bvid,
    popularity: Number(row.popularity || 0.0),
    sentiment: Number(row.sentiment || 0.0),
    comment_quality: Number(row.comment_quality || 0.0),
    danmaku_count: Number(row.danmaku_count || 0),
    comment_count: Number(row.comment_count || 0),
    subtitle_count: Number(row.subtitle_count || 0),
    category_hint: row.category_hint,
  }
}

/**
 * 并行统计数据库中某视频的评论、弹幕、字幕记录数。
 * @param {string} bvid
 */
async function getVideoContentCounts(bvid) {
  const db = getPool()
  const [[commentRows], [danmakuRows], [subtitleRows]] = await Promise.all([
    db.execute('SELECT COUNT(*) AS cnt FROM comments WHERE bvid = ?', [bvid]),
    db.execute('SELECT COUNT(*) AS cnt FROM danmaku WHERE bvid = ?', [bvid]),
    db.execute('SELECT COUNT(*) AS cnt FROM subtitles WHERE bvid = ?', [bvid]),
  ])

  return {
    comments: Number(commentRows[0].cnt || 0),
    danmaku: Number(danmakuRows[0].cnt || 0),
    subtitles: Number(subtitleRows[0].cnt || 0),
  }
}

/**
 * 判断视频是否已存在于 videos 表。
 * @param {string} bvid
 * @returns {Promise<boolean>}
 */
async function videoExists(bvid) {
  const db = getPool()
  const [rows] = await db.execute(
    'SELECT bvid FROM videos WHERE bvid = ? LIMIT 1',
    [bvid],
  )
  return Array.isArray(rows) && rows.length > 0
}

/**
 * 若采集子进程返回了部分分项错误，则抛出 502 错误。
 * @param {Array<Record<string, any>>} errors
 */
function throwIfPartErrors(errors) {
  if (!Array.isArray(errors) || errors.length === 0) {
    return
  }

  const details = []
  for (const item of errors) {
    details.push(`${item.part}: ${item.error}`)
  }

  throw new HttpError(
    502,
    `部分视频数据采集失败：${details.join('；')}`,
    'partial_crawl_failed',
  )
}

/**
 * 单独采集并入库一个视频数据类别（info / comments / danmaku / subtitles）。
 * @param {string} rawBvid
 * @param {string} part
 * @returns {Promise<{ bvid: string, persisted: string[] }>}
 */
export async function crawlSinglePart(rawBvid, part) {
  const bvid = validateBvid(rawBvid)
  if (!RAW_PARTS.includes(part)) {
    throw new HttpError(400, `不支持的采集类型：${part}`)
  }

  const persisted = await withVideoLock(bvid, async () => {
    const cancelKey = videoCancelKey(bvid)
    resetCancelToken(cancelKey)

    try {
      const hadVideo = await videoExists(bvid)
      const crawlResult = await crawlVideo(bvid, [part])
      const includeInfo = part === 'info' || !hadVideo
      const savedParts = await persistCrawlResult(
        bvid,
        [part],
        includeInfo,
        crawlResult,
      )
      throwIfPartErrors(crawlResult.errors)

      const existsAfterPersist = await videoExists(bvid)
      if (savedParts.length > 0 && existsAfterPersist) {
        raiseIfCancelled(cancelKey)
        await analyzeVideoInPython(bvid)
        raiseIfCancelled(cancelKey)
      }

      return savedParts
    } finally {
      clearCancelToken(cancelKey)
    }
  })

  return { bvid, persisted }
}

/**
 * 计算单个视频的匹配度分和综合分。
 * @param {string} bvid
 * @param {string | null} query
 */
async function getVideoAnalysisSummary(bvid, query) {
  const analysis = await getAnalysisData(bvid)
  if (!analysis) {
    return {
      relevance_score: 0.0,
      comprehensive_score: 0.0,
    }
  }

  const comprehensiveScore =
    0.4 * analysis.popularity +
    0.3 * analysis.sentiment +
    0.3 * analysis.comment_quality

  let relevanceScore = 0.0
  if (query) {
    relevanceScore = await computeRelevanceInPython(bvid, query)
  }

  return {
    relevance_score: roundNumber(relevanceScore, 4),
    comprehensive_score: roundNumber(comprehensiveScore, 4),
  }
}

/**
 * 获取单个视频完整数据；视频未入库或三类内容全为空时自动采集并分析。
 * @param {string} rawBvid
 * @param {string | null} query
 */
export async function getFullVideo(rawBvid, query = null) {
  const bvid = validateBvid(rawBvid)
  const crawled = []

  await withVideoLock(bvid, async () => {
    const cancelKey = videoCancelKey(bvid)
    resetCancelToken(cancelKey)

    try {
      const hasVideo = await videoExists(bvid)
      let contentCounts = { comments: 0, danmaku: 0, subtitles: 0 }
      if (hasVideo) {
        contentCounts = await getVideoContentCounts(bvid)
      }

      const allContentEmpty =
        contentCounts.comments === 0 &&
        contentCounts.danmaku === 0 &&
        contentCounts.subtitles === 0

      if (!hasVideo || allContentEmpty) {
        const crawlResult = await crawlVideo(bvid, RAW_PARTS)
        const persisted = await persistCrawlResult(
          bvid,
          RAW_PARTS,
          true,
          crawlResult,
        )
        if (Array.isArray(crawlResult.errors) && crawlResult.errors.length > 0) {
          throwIfPartErrors(crawlResult.errors)
        }
        raiseIfCancelled(cancelKey)
        await analyzeVideoInPython(bvid)
        raiseIfCancelled(cancelKey)
        for (const item of persisted) {
          crawled.push(item)
        }
        crawled.push('analysis')
      } else {
        const existingAnalysis = await getAnalysisData(bvid)
        if (!existingAnalysis) {
          raiseIfCancelled(cancelKey)
          await analyzeVideoInPython(bvid)
          raiseIfCancelled(cancelKey)
          crawled.push('analysis')
        }
      }
    } finally {
      clearCancelToken(cancelKey)
    }
  })

  const [video, comments, danmaku, subtitles, existingAnalysis] = await Promise.all([
    getVideoDetailData(bvid),
    getCommentsData(bvid, 0, null),
    getAllDanmakuData(bvid),
    getSubtitlesData(bvid),
    getAnalysisData(bvid),
  ])

  let analysis = existingAnalysis
  if (!analysis) {
    analysis = {
      bvid,
      popularity: 0.0,
      sentiment: 0.0,
      comment_quality: 0.0,
      danmaku_count: 0,
      comment_count: 0,
      subtitle_count: 0,
      category_hint: null,
    }
  }

  const summary = await getVideoAnalysisSummary(bvid, query)
  analysis.relevance_score = summary.relevance_score
  analysis.comprehensive_score = summary.comprehensive_score

  return {
    bvid,
    crawled,
    video,
    comments: {
      total: comments.items.length,
      items: comments.items,
    },
    danmaku: {
      total: danmaku.items.length,
      items: danmaku.items,
    },
    subtitles: {
      total: subtitles.items.length,
      items: subtitles.items,
    },
    analysis,
  }
}
