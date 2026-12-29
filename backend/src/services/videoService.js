/**
 * 单视频查询、按需采集、入库与分析编排服务。
 */

import fs from 'node:fs'
import { getPrisma, serializeRow } from '../db.js'
import { HttpError } from '../errors.js'
import { validateBvid } from '../validators.js'
import { requireActiveUserCookie } from './cookieService.js'
import { createRunningTask, finishTask } from './taskService.js'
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
  persistCrawlResultWithPrisma,
} from './videoPersistService.js'

const RAW_PARTS = ['info', 'comments', 'danmaku', 'subtitles']
const CONTENT_PARTS = ['comments', 'danmaku', 'subtitles']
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

const MAX_KEYWORD_TOKENS = 8

/**
 * 将关键词字符串按空白拆分为去重后的查询词数组。
 * @param {unknown} rawKeyword
 * @returns {string[]}
 */
export function parseKeywordTokens(rawKeyword) {
  if (typeof rawKeyword !== 'string') {
    return []
  }

  const trimmed = rawKeyword.trim()
  if (!trimmed) {
    return []
  }

  const seen = new Set()
  const tokens = []
  for (const part of trimmed.split(/\s+/)) {
    if (!part || seen.has(part)) {
      continue
    }
    seen.add(part)
    tokens.push(part)
    if (tokens.length >= MAX_KEYWORD_TOKENS) {
      break
    }
  }
  return tokens
}

/**
 * 按 rpid 游标分页读取视频评论；limit 为 null 时返回全部评论。
 * 传入 keyword 时，先在数据库层过滤，再按 rpid 升序分页。
 * @param {string} bvid
 * @param {number} cursor
 * @param {number | null} limit
 * @param {string} [keyword]
 */
export async function getCommentsData(bvid, cursor = 0, limit = 20, keyword = '') {
  const prisma = getPrisma()
  const tokens = parseKeywordTokens(keyword)

  const where = {
    bvid,
    rpid: { gt: BigInt(cursor) },
  }

  if (tokens.length > 0) {
    const andConditions = []
    for (const token of tokens) {
      const orConditions = [
        { message: { contains: token } },
        { user_name: { contains: token } },
        { ip_location: { contains: token } },
        { image_urls: { contains: token } },
        { ctime_text: { contains: token } },
        { sex: { contains: token } },
      ]
      if (/^\d+$/.test(token)) {
        const numericId = BigInt(token)
        orConditions.push({ rpid: numericId })
        orConditions.push({ mid: numericId })
      }
      andConditions.push({ OR: orConditions })
    }
    where.AND = andConditions
  }

  const queryOptions = {
    where,
    orderBy: { rpid: 'asc' },
  }

  let safeLimit = null
  if (limit !== null) {
    safeLimit = Math.max(1, Number(limit))
    queryOptions.take = safeLimit + 1
  }

  const rows = await prisma.comment.findMany(queryOptions)

  let hasMore = false
  let sliceRows = rows
  if (safeLimit !== null && rows.length > safeLimit) {
    hasMore = true
    sliceRows = rows.slice(0, safeLimit)
  }

  const items = []
  for (const row of sliceRows) {
    items.push(serializeRow(row))
  }

  let nextCursor = null
  if (hasMore && items.length > 0) {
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
 * 按分 P CID、关键词与排序方式分页读取视频弹幕。
 * @param {string} bvid
 * @param {number} cursor
 * @param {number} limit
 * @param {number | null} cid
 * @param {'time' | 'weight'} sortBy
 * @param {string} [keyword]
 */
export async function getPagedDanmakuData(bvid, cursor, limit, cid, sortBy, keyword = '') {
  const prisma = getPrisma()
  const tokens = parseKeywordTokens(keyword)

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

  if (tokens.length > 0) {
    const andConditions = []
    for (const token of tokens) {
      andConditions.push({
        OR: [
          { content: { contains: token } },
          { time_text: { contains: token } },
          { hash: { contains: token } },
        ],
      })
    }
    where.AND = andConditions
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

  const base = {
    bvid,
    popularity: Number(row.popularity || 0.0),
    sentiment: Number(row.sentiment || 0.0),
    comment_quality: Number(row.comment_quality || 0.0),
    danmaku_count: Number(row.danmaku_count || 0),
    comment_count: Number(row.comment_count || 0),
    subtitle_count: Number(row.subtitle_count || 0),
    category_hint: row.category_hint,
  }

  return {
    ...base,
    comprehensive_score: calculateComprehensiveScore(base),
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
function resolveTaskErrorStatus(error) {
  if (error && error.code === 'cancelled') {
    return 'cancelled'
  }
  return 'failed'
}

function resolveTaskErrorMessage(error) {
  if (error && typeof error.detail === 'string' && error.detail) {
    return error.detail
  }
  if (error && typeof error.message === 'string' && error.message) {
    return error.message
  }
  return '任务执行失败'
}

/**
 * 采集入库后清理本次子进程生成的临时 CSV/JSON 文件，避免 crawler/output 长期膨胀。
 * @param {Record<string, any> | null | undefined} crawlResult
 */
function cleanupCrawlTempFiles(crawlResult) {
  if (!crawlResult || typeof crawlResult !== 'object') {
    return
  }
  const parts = crawlResult.parts
  if (!parts || typeof parts !== 'object') {
    return
  }

  const filePaths = new Set()
  if (parts.info && typeof parts.info.path === 'string' && parts.info.path) {
    filePaths.add(parts.info.path)
  }

  for (const partName of ['comments', 'danmaku', 'subtitles']) {
    const partObj = parts[partName]
    if (partObj && Array.isArray(partObj.paths)) {
      for (const filePath of partObj.paths) {
        if (typeof filePath === 'string' && filePath) {
          filePaths.add(filePath)
        }
      }
    }
  }

  for (const filePath of filePaths) {
    try {
      if (fs.existsSync(filePath)) {
        fs.unlinkSync(filePath)
      }
    } catch {
      // 忽略清理失败，不影响已入库结果
    }
  }
}

export async function crawlSinglePart(rawBvid, part, userId = null) {
  const bvid = validateBvid(rawBvid)
  if (!RAW_PARTS.includes(part)) {
    throw new HttpError(400, `不支持的采集类型：${part}`)
  }

  const userCookie = await requireActiveUserCookie(userId)

  const persisted = await withVideoLock(bvid, async () => {
    const cancelKey = videoCancelKey(bvid)
    resetCancelToken(cancelKey, userId)
    const taskId = await createRunningTask({
      userId,
      bvid,
      taskType: `crawl_${part}`,
      message: `正在采集 ${part}`,
    })

    let crawlResult = null
    try {
      const hadVideo = await videoExists(bvid)
      crawlResult = await crawlVideo(bvid, [part], userCookie)
      throwIfPartErrors(crawlResult.errors)
      const includeInfo = part === 'info' || !hadVideo
      const savedParts = await persistCrawlResultWithPrisma(
        bvid,
        [part],
        includeInfo,
        crawlResult,
      )
      raiseIfCancelled(cancelKey)
      await finishTask(taskId, {
        status: 'succeeded',
        message: `采集完成：${savedParts.join(', ')}`,
      })

      return savedParts
    } catch (error) {
      await finishTask(taskId, {
        status: resolveTaskErrorStatus(error),
        message: '采集未完成',
        errorMessage: resolveTaskErrorMessage(error),
      }).catch(() => {})
      throw error
    } finally {
      cleanupCrawlTempFiles(crawlResult)
      clearCancelToken(cancelKey)
    }
  })

  return { bvid, persisted }
}

/**
 * 一次性采集单个视频的全部原始数据（基础信息、一级评论、弹幕、字幕），不执行分析。
 * @param {string} rawBvid
 * @param {number | null} [userId]
 * @returns {Promise<{ bvid: string, persisted: string[] }>}
 */
export async function crawlAllParts(rawBvid, userId = null) {
  const bvid = validateBvid(rawBvid)
  const userCookie = await requireActiveUserCookie(userId)

  const persisted = await withVideoLock(bvid, async () => {
    const cancelKey = videoCancelKey(bvid)
    resetCancelToken(cancelKey, userId)
    const taskId = await createRunningTask({
      userId,
      bvid,
      taskType: 'crawl_all',
      message: '正在采集视频全部原始信息',
    })

    let crawlResult = null
    try {
      crawlResult = await crawlVideo(bvid, RAW_PARTS, userCookie)
      throwIfPartErrors(crawlResult.errors)
      const savedParts = await persistCrawlResultWithPrisma(
        bvid,
        RAW_PARTS,
        true,
        crawlResult,
      )
      raiseIfCancelled(cancelKey)
      await finishTask(taskId, {
        status: 'succeeded',
        message: `全部信息采集完成：${savedParts.join(', ')}`,
      })
      return savedParts
    } catch (error) {
      await finishTask(taskId, {
        status: resolveTaskErrorStatus(error),
        message: '采集未完成',
        errorMessage: resolveTaskErrorMessage(error),
      }).catch(() => {})
      throw error
    } finally {
      cleanupCrawlTempFiles(crawlResult)
      clearCancelToken(cancelKey)
    }
  })

  return { bvid, persisted }
}

/**
 * 采集单个视频的三类内容数据（评论、弹幕、字幕），不重复采集基础信息。
 * @param {string} rawBvid
 * @param {number | null} [userId]
 * @returns {Promise<{ bvid: string, persisted: string[] }>}
 */
export async function crawlContentParts(rawBvid, userId = null) {
  const bvid = validateBvid(rawBvid)
  const userCookie = await requireActiveUserCookie(userId)

  const persisted = await withVideoLock(bvid, async () => {
    const cancelKey = videoCancelKey(bvid)
    resetCancelToken(cancelKey, userId)
    const taskId = await createRunningTask({
      userId,
      bvid,
      taskType: 'crawl_content',
      message: '正在后台采集评论、弹幕与字幕',
    })

    let crawlResult = null
    try {
      crawlResult = await crawlVideo(bvid, CONTENT_PARTS, userCookie)
      throwIfPartErrors(crawlResult.errors)
      const savedParts = await persistCrawlResultWithPrisma(
        bvid,
        CONTENT_PARTS,
        false,
        crawlResult,
      )
      raiseIfCancelled(cancelKey)
      await finishTask(taskId, {
        status: 'succeeded',
        message: `后台采集完成：${savedParts.join(', ')}`,
      })
      return savedParts
    } catch (error) {
      await finishTask(taskId, {
        status: resolveTaskErrorStatus(error),
        message: '后台采集未完成',
        errorMessage: resolveTaskErrorMessage(error),
      }).catch(() => {})
      throw error
    } finally {
      cleanupCrawlTempFiles(crawlResult)
      clearCancelToken(cancelKey)
    }
  })

  return { bvid, persisted }
}

/**
 * 后台异步触发评论/弹幕/字幕采集，不阻塞当前 HTTP 响应。
 * @param {string} rawBvid
 * @param {number | null} [userId]
 */
export function triggerBackgroundContentCrawl(rawBvid, userId = null) {
  crawlContentParts(rawBvid, userId).catch(() => {
    // 失败或取消状态已由 crawlContentParts 写入 video_tasks，不抛出未处理异常
  })
}

/**
 * 基于数据库内已采集的视频数据执行或重算 NLP 分析（无需 Bilibili Cookie，不发起外网爬取）。
 * 返回完整评分：基础热度、弹幕情感、评论质量、综合评分，以及传入 query 时的匹配度分。
 * @param {string} rawBvid
 * @param {string | null} [query]
 * @param {number | null} [userId]
 */
export async function analyzeVideo(rawBvid, query = null, userId = null) {
  const bvid = validateBvid(rawBvid)

  await withVideoLock(bvid, async () => {
    const cancelKey = videoCancelKey(bvid)
    resetCancelToken(cancelKey, userId)
    const taskId = await createRunningTask({
      userId,
      bvid,
      taskType: 'analysis',
      message: '正在执行 NLP 分析与评分计算',
    })

    try {
      const hasVideo = await videoExists(bvid)
      if (!hasVideo) {
        throw new HttpError(404, '视频尚未采集入库，请先采集视频数据后再执行分析')
      }

      raiseIfCancelled(cancelKey)
      await analyzeVideoWithPrisma(bvid)
      raiseIfCancelled(cancelKey)
      await finishTask(taskId, {
        status: 'succeeded',
        message: '视频分析完成',
      })
    } catch (error) {
      await finishTask(taskId, {
        status: resolveTaskErrorStatus(error),
        message: '分析未完成',
        errorMessage: resolveTaskErrorMessage(error),
      }).catch(() => {})
      throw error
    } finally {
      clearCancelToken(cancelKey)
    }
  })

  let relevancePromise = Promise.resolve(null)
  if (query) {
    relevancePromise = computeRelevanceWithPrisma(bvid, query)
  }

  const [analysis, rawRelevance] = await Promise.all([
    getAnalysisData(bvid),
    relevancePromise,
  ])

  if (!analysis) {
    throw new HttpError(500, '视频分析结果生成失败')
  }

  let relevanceScore = null
  if (rawRelevance !== null) {
    relevanceScore = roundNumber(rawRelevance, 4)
  }

  analysis.relevance_score = relevanceScore
  analysis.comprehensive_score = calculateComprehensiveScore(analysis)

  return {
    bvid,
    analysis,
  }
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
 * 纯只读获取单个视频完整数据（不触发外部爬取，也不隐式写库）。
 * @param {string} rawBvid
 * @param {string | null} query
 */
export async function getFullVideo(rawBvid, query = null) {
  const bvid = validateBvid(rawBvid)
  const hasVideo = await videoExists(bvid)
  if (!hasVideo) {
    throw new HttpError(404, '视频不存在，请先采集视频数据')
  }

  const crawled = []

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
