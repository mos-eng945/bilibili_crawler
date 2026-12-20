/**
 * 单视频查询、按需采集、入库与分析编排服务。
 */

import { getPrisma, serializeRow } from '../db.js'
import { HttpError } from '../errors.js'
import { validateBvid } from '../validators.js'
import {
  clearCancelToken,
  crawlVideo,
  raiseIfCancelled,
  resetCancelToken,
  videoCancelKey,
} from './pythonBridge.js'
import {
  analyzeVideoWithPrisma,
  computeRelevanceWithPrisma,
  persistAndAnalyzeWithPrisma,
} from './videoPersistService.js'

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
  const prisma = getPrisma()
  const [videoRow, tagRows] = await Promise.all([
    prisma.video.findUnique({ where: { bvid } }),
    prisma.videoTag.findMany({
      where: { bvid },
      select: { tag: true },
    }),
  ])

  if (!videoRow) {
    return null
  }

  let upName = ''
  if (videoRow.mid !== null && videoRow.mid !== undefined) {
    const upInfo = await prisma.upInfo.findUnique({
      where: { mid: videoRow.mid },
      select: { up_name: true },
    })
    if (upInfo && upInfo.up_name) {
      upName = upInfo.up_name
    }
  }

  const video = serializeRow(videoRow)
  const tags = []
  for (const row of tagRows) {
    tags.push(row.tag)
  }

  video.up_name = upName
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
  const prisma = getPrisma()
  const queryOptions = {
    where: {
      bvid,
      rpid: { gt: BigInt(cursor) },
    },
    orderBy: { rpid: 'asc' },
  }
  if (limit !== null) {
    queryOptions.take = Math.max(1, Number(limit))
  }

  const rows = await prisma.comment.findMany(queryOptions)

  const items = []
  for (const row of rows) {
    items.push(serializeRow(row))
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
  const prisma = getPrisma()
  const rows = await prisma.danmaku.findMany({
    where: { bvid },
    orderBy: [
      { cid: 'asc' },
      { time_text: 'asc' },
      { weight: 'desc' },
      { id: 'asc' },
    ],
  })

  const items = []
  for (const row of rows) {
    items.push(serializeRow(row))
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
  const prisma = getPrisma()

  const cidRows = await prisma.danmaku.findMany({
    where: { bvid },
    distinct: ['cid'],
    select: { cid: true },
    orderBy: { cid: 'asc' },
  })
  const cids = []
  for (const row of cidRows) {
    cids.push(Number(row.cid || 0))
  }

  const where = { bvid }
  if (cid !== null) {
    where.cid = BigInt(cid)
  }

  let orderBy = [
    { cid: 'asc' },
    { time_text: 'asc' },
    { weight: 'desc' },
    { id: 'asc' },
  ]
  if (sortBy === 'weight') {
    orderBy = [
      { cid: 'asc' },
      { weight: 'desc' },
      { time_text: 'asc' },
      { id: 'asc' },
    ]
  }

  const safeOffset = Math.max(0, Number(cursor))
  const safeLimitPlusOne = Math.max(1, Number(limit)) + 1

  const rows = await prisma.danmaku.findMany({
    where,
    orderBy,
    skip: safeOffset,
    take: safeLimitPlusOne,
  })

  let hasMore = false
  let sliceRows = []
  if (rows.length > limit) {
    hasMore = true
    sliceRows = rows.slice(0, limit)
  } else {
    sliceRows = rows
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
  const prisma = getPrisma()
  const rows = await prisma.subtitle.findMany({
    where: { bvid },
    orderBy: [
      { cid: 'asc' },
      { page: 'asc' },
      { start_time: 'asc' },
    ],
  })

  const items = []
  for (const row of rows) {
    const serialized = serializeRow(row)
    if (serialized.start_time !== null && serialized.start_time !== undefined) {
      serialized.start_time = Number(serialized.start_time)
    }
    if (serialized.end_time !== null && serialized.end_time !== undefined) {
      serialized.end_time = Number(serialized.end_time)
    }
    items.push(serialized)
  }

  return { items }
}

/**
 * 读取 video_scores 中已经计算完成的分析结果。
 * @param {string} bvid
 */
export async function getAnalysisData(bvid) {
  const prisma = getPrisma()
  const row = await prisma.videoScore.findUnique({
    where: { bvid },
  })

  if (!row) {
    return null
  }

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
  const prisma = getPrisma()
  const [comments, danmaku, subtitles] = await Promise.all([
    prisma.comment.count({ where: { bvid } }),
    prisma.danmaku.count({ where: { bvid } }),
    prisma.subtitle.count({ where: { bvid } }),
  ])

  return {
    comments,
    danmaku,
    subtitles,
  }
}

/**
 * 判断视频是否已存在于 videos 表。
 * @param {string} bvid
 * @returns {Promise<boolean>}
 */
async function videoExists(bvid) {
  const prisma = getPrisma()
  const row = await prisma.video.findUnique({
    where: { bvid },
    select: { bvid: true },
  })
  return Boolean(row)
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
      throwIfPartErrors(crawlResult.errors)
      const includeInfo = part === 'info' || !hadVideo
      const savedParts = await persistAndAnalyzeWithPrisma(
        bvid,
        [part],
        includeInfo,
        crawlResult,
      )
      raiseIfCancelled(cancelKey)

      return savedParts
    } finally {
      clearCancelToken(cancelKey)
    }
  })

  return { bvid, persisted }
}

/**
 * 根据已读取的分析数据计算综合分（避免重复查询 video_scores）。
 * @param {Record<string, any> | null} analysis
 * @returns {number}
 */
function calculateComprehensiveScore(analysis) {
  if (!analysis) {
    return 0.0
  }
  const comprehensiveScore =
    0.4 * analysis.popularity
    + 0.3 * analysis.sentiment
    + 0.3 * analysis.comment_quality
  return roundNumber(comprehensiveScore, 4)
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
        throwIfPartErrors(crawlResult.errors)
        const persisted = await persistAndAnalyzeWithPrisma(
          bvid,
          RAW_PARTS,
          true,
          crawlResult,
        )
        raiseIfCancelled(cancelKey)
        for (const item of persisted) {
          crawled.push(item)
        }
        crawled.push('analysis')
      } else {
        const existingAnalysis = await getAnalysisData(bvid)
        if (!existingAnalysis) {
          raiseIfCancelled(cancelKey)
          await analyzeVideoWithPrisma(bvid)
          raiseIfCancelled(cancelKey)
          crawled.push('analysis')
        }
      }
    } finally {
      clearCancelToken(cancelKey)
    }
  })

  let relevancePromise = Promise.resolve(null)
  if (query) {
    relevancePromise = computeRelevanceWithPrisma(bvid, query)
  }

  const [video, comments, danmaku, subtitles, existingAnalysis, rawRelevance] =
    await Promise.all([
      getVideoDetailData(bvid),
      getCommentsData(bvid, 0, null),
      getAllDanmakuData(bvid),
      getSubtitlesData(bvid),
      getAnalysisData(bvid),
      relevancePromise,
    ])

  let analysis = existingAnalysis
  let relevanceScore = null
  let comprehensiveScore = 0.0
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
    relevanceScore = 0.0
  } else {
    comprehensiveScore = calculateComprehensiveScore(analysis)
    if (rawRelevance !== null) {
      relevanceScore = roundNumber(rawRelevance, 4)
    }
  }

  analysis.relevance_score = relevanceScore
  analysis.comprehensive_score = comprehensiveScore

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
