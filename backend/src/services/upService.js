/**
 * UP 主公开视频表替换与查询服务。
 * 与 recommendService 保持一致：up_search_videos 仅保留当前查询 UP 主的全部公开视频，
 * 同一 MID 直接读取数据库缓存，MID 变化时在单个事务内清空并写入新结果。
 */

import { getPrisma } from '../db.js'
import { HttpError } from '../errors.js'
import { requireActiveUserCookie } from './cookieService.js'
import { fetchUpVideos } from '../crawler/upCrawler.js'
import { createRunningTask, finishTask } from './taskService.js'
import { calculatePopularity, roundNumber } from './videoService.js'

/** @type {Map<string, Promise<unknown>>} */
const upTableLockChains = new Map()

/**
 * 按 userId 对 up_search_videos 的表替换操作加进程内串行锁，不同用户互不阻塞。
 * @template T
 * @param {number} userId
 * @param {() => Promise<T>} task
 * @returns {Promise<T>}
 */
async function withUpTableLock(userId, task) {
  const lockKey = String(userId)
  const previous = upTableLockChains.get(lockKey) || Promise.resolve()
  let releaseCurrent
  const currentDone = new Promise((resolve) => {
    releaseCurrent = resolve
  })
  const chained = previous.then(() => currentDone)
  upTableLockChains.set(lockKey, chained)

  await previous
  try {
    return await task()
  } finally {
    releaseCurrent()
    if (upTableLockChains.get(lockKey) === chained) {
      upTableLockChains.delete(lockKey)
    }
  }
}

/**
 * 安全转换非负整数。
 * @param {unknown} value
 * @returns {number}
 */
function parseNonNegativeInt(value) {
  const parsed = Number.parseInt(String(value || 0), 10)
  if (Number.isNaN(parsed) || parsed < 0) {
    return 0
  }
  return parsed
}

/**
 * UP 主 MID 变化（或强制重采）时抓取全部公开视频，并在单个数据库事务中替换 up_search_videos。
 * @param {number} mid
 * @param {number | null} [userId]
 * @param {{ force?: boolean }} [options]
 * @returns {Promise<boolean>}
 */
export async function replaceUpTableIfNeeded(mid, userId = null, options = {}) {
  if (userId === null || userId === undefined) {
    throw new HttpError(401, '请先登录后再查询 UP 主视频')
  }

  const force = Boolean(options && options.force)

  return withUpTableLock(userId, async () => {
    const prisma = getPrisma()
    const ownerId = BigInt(userId)
    const targetMid = BigInt(mid)

    if (!force) {
      const activeRow = await prisma.upSearchVideo.findFirst({
        where: { user_id: ownerId },
        select: { query_mid: true },
      })
      if (activeRow && activeRow.query_mid === targetMid) {
        return false
      }
    }

    const userCookie = await requireActiveUserCookie(userId)
    const taskId = await createRunningTask({
      userId,
      bvid: `UP:${mid}`,
      taskType: 'crawl_up',
      message: `正在采集 UP 主 ${mid} 的公开视频`,
    })

    try {
      const upResult = await fetchUpVideos(mid, userCookie)

      let rows = []
      if (Array.isArray(upResult.videos)) {
        rows = upResult.videos
      }

      let upName = String(upResult.up_name || '').trim()
      if (!upName && rows.length > 0 && rows[0].author) {
        upName = String(rows[0].author).trim()
      }

      let faceUrl = String(upResult.face_url || '').trim()
      if (!faceUrl) {
        const existingUp = await prisma.upInfo.findUnique({
          where: { mid: targetMid },
          select: { face_url: true },
        })
        if (existingUp && existingUp.face_url) {
          faceUrl = existingUp.face_url
        }
      }

      const followerCount = parseNonNegativeInt(upResult.follower_count)
      let upTotal = rows.length
      const parsedTotal = parseNonNegativeInt(upResult.total)
      if (parsedTotal > 0) {
        upTotal = parsedTotal
      }

      const createdAt = new Date()
      const data = []
      for (const row of rows) {
        const viewCount = parseNonNegativeInt(row.play_count)
        const likeCount = parseNonNegativeInt(row.like)
        const favoriteCount = parseNonNegativeInt(row.favorite_count)
        const danmakuCount = parseNonNegativeInt(row.danmaku_count)
        const durationSeconds = parseNonNegativeInt(row.duration_seconds)
        const popularity = calculatePopularity(
          viewCount,
          likeCount,
          favoriteCount,
          danmakuCount,
        )

        data.push({
          user_id: ownerId,
          query_mid: targetMid,
          up_name: upName,
          face_url: faceUrl,
          follower_count: BigInt(followerCount),
          up_total: upTotal,
          bvid: String(row.bvid || '').trim(),
          title: String(row.title || ''),
          cover_url: String(row.cover_url || ''),
          view_count: BigInt(viewCount),
          like_count: BigInt(likeCount),
          favorite_count: BigInt(favoriteCount),
          danmaku_count: BigInt(danmakuCount),
          duration_seconds: durationSeconds,
          published_at: String(row.pubdate || row.published_at || ''),
          score: roundNumber(popularity, 4),
          created_at: createdAt,
        })
      }

      await prisma.$transaction(async (tx) => {
        await tx.upSearchVideo.deleteMany({
          where: { user_id: ownerId },
        })
        if (data.length > 0) {
          await tx.upSearchVideo.createMany({ data })
        }
      })

      let upLabel = String(mid)
      if (upName) {
        upLabel = `${upName} (${mid})`
      }
      await finishTask(taskId, {
        status: 'succeeded',
        message: `UP 主 ${upLabel} 采集完成，共 ${data.length} 条视频`,
      })
      return true
    } catch (error) {
      let errText = 'UP 主视频采集失败'
      if (error && typeof error.detail === 'string' && error.detail) {
        errText = error.detail
      } else if (error && typeof error.message === 'string' && error.message) {
        errText = error.message
      }
      await finishTask(taskId, {
        status: 'failed',
        message: `UP 主 ${mid} 采集失败`,
        errorMessage: errText,
      }).catch(() => {})
      if (error instanceof HttpError) {
        throw error
      }
      throw new HttpError(500, `UP 主视频写入数据库失败：${error.message}`)
    }
  })
}

/**
 * 从 up_search_videos 读取当前用户查询的 UP 主全部公开视频（按播放量降序）。
 * @param {number} mid
 * @param {number} userId
 */
export async function queryUpTable(mid, userId) {
  const prisma = getPrisma()
  const rows = await prisma.upSearchVideo.findMany({
    where: {
      user_id: BigInt(userId),
      query_mid: BigInt(mid),
    },
    orderBy: [{ view_count: 'desc' }, { id: 'asc' }],
  })

  let upName = ''
  let faceUrl = ''
  let followerCount = 0
  let total = rows.length

  if (rows.length > 0) {
    upName = String(rows[0].up_name || '')
    faceUrl = String(rows[0].face_url || '')
    followerCount = Number(rows[0].follower_count || 0)
    const savedTotal = Number(rows[0].up_total || 0)
    if (savedTotal > 0) {
      total = savedTotal
    }
  }

  const videos = []
  for (const row of rows) {
    videos.push({
      bvid: String(row.bvid || ''),
      title: String(row.title || ''),
      cover_url: String(row.cover_url || ''),
      view_count: Number(row.view_count || 0),
      score: roundNumber(Number(row.score || 0), 4),
    })
  }

  return {
    mid,
    up_name: upName,
    face_url: faceUrl,
    follower_count: followerCount,
    total,
    videos,
  }
}
