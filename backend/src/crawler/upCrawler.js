/**
 * Bilibili UP 主全部公开视频采集模块（纯 JS）。
 */

import { HttpError } from '../errors.js'
import {
  checkLoginAndWarmWbi,
  getUpFollowerCount,
  getUserVideos,
  getVideoInfo,
  getWbiMixinKey,
} from './bilibiliApi.js'
import {
  cleanHtmlText,
  formatPublishedAt,
  normalizeUrl,
  parseDurationSeconds,
  requestWithRetry,
  runConcurrently,
} from './common.js'

const DEFAULT_PAGE_SIZE = 50
const DEFAULT_WORKERS = 3
const MAX_WORKERS = 5

/**
 * 安全获取 UP 主粉丝数，失败返回 0。
 * @param {number} mid
 * @param {string} cookie
 * @returns {Promise<number>}
 */
async function fetchFollowerCountSafely(mid, cookie) {
  try {
    return await requestWithRetry(() => getUpFollowerCount(mid, cookie), { attempts: 3 })
  } catch {
    return 0
  }
}

/**
 * 安全获取单个视频详情，失败返回 null。
 * @param {string} bvid
 * @param {string} cookie
 */
async function fetchVideoInfoSafely(bvid, cookie) {
  try {
    return await requestWithRetry(() => getVideoInfo(bvid, cookie), { attempts: 3 })
  } catch {
    return null
  }
}

/**
 * 把 UP 主空间中的单条视频转换成标准化记录。
 * @param {Record<string, any>} item
 * @param {Record<string, any> | null} videoInfo
 * @param {number} authorFollowerCount
 */
function parseUserVideoRow(item, videoInfo, authorFollowerCount) {
  let author = item.author || ''
  let mid = item.mid || 0
  let partition = item.typename || item.tname || ''
  let tags = item.tag || item.tags || ''
  let durationSeconds = parseDurationSeconds(item.duration || item.length)
  let coverUrl = normalizeUrl(item.pic || item.cover || '')
  let like = item.like || 0
  let commentCount = item.review || item.comment || 0
  let favoriteCount = item.favorites || 0
  let shareCount = item.share || 0
  let playCount = item.play || 0
  let danmakuCount = item.video_review || 0
  let publishedAt = formatPublishedAt(item.created || item.pubdate)

  if (videoInfo && typeof videoInfo === 'object') {
    const owner = videoInfo.owner || {}
    const stat = videoInfo.stat || {}
    if (owner.name) {
      author = owner.name
    }
    if (owner.mid) {
      mid = owner.mid
    }
    if (stat.like) {
      like = stat.like
    }
    if (stat.reply) {
      commentCount = stat.reply
    }
    if (stat.favorite) {
      favoriteCount = stat.favorite
    }
    if (stat.share) {
      shareCount = stat.share
    }
    if (stat.view) {
      playCount = stat.view
    }
    if (stat.danmaku) {
      danmakuCount = stat.danmaku
    }
    if (videoInfo.tname) {
      partition = videoInfo.tname
    }
    if (videoInfo.tag) {
      tags = videoInfo.tag
    }
    if (videoInfo.duration) {
      durationSeconds = parseDurationSeconds(videoInfo.duration)
    }
    if (videoInfo.pic) {
      coverUrl = normalizeUrl(videoInfo.pic)
    }
    if (videoInfo.pubdate) {
      publishedAt = formatPublishedAt(videoInfo.pubdate)
    }
  }

  return {
    bvid: String(item.bvid || '').trim(),
    title: cleanHtmlText(item.title || ''),
    description: cleanHtmlText(item.description || ''),
    published_at: publishedAt,
    author: cleanHtmlText(author),
    mid,
    partition,
    tags,
    duration_seconds: durationSeconds,
    cover_url: coverUrl,
    like,
    comment_count: commentCount,
    favorite_count: favoriteCount,
    share_count: shareCount,
    author_follower_count: authorFollowerCount,
    play_count: playCount,
    danmaku_count: danmakuCount,
  }
}

/**
 * 采集指定 UP 主的全部公开视频。
 * @param {number} mid
 * @param {string} userCookie
 * @param {{ pageSize?: number, workers?: number }} [options]
 */
export async function fetchUpVideos(mid, userCookie, options = {}) {
  if (!Number.isInteger(mid) || mid <= 0) {
    throw new HttpError(400, 'UP 主 MID 必须大于 0')
  }

  let pageSize = DEFAULT_PAGE_SIZE
  if (typeof options.pageSize === 'number' && options.pageSize >= 1 && options.pageSize <= 50) {
    pageSize = Math.trunc(options.pageSize)
  }

  let workers = DEFAULT_WORKERS
  if (typeof options.workers === 'number') {
    workers = Math.max(1, Math.min(Math.trunc(options.workers), MAX_WORKERS))
  }

  const loginCheck = await checkLoginAndWarmWbi(userCookie)
  if (!loginCheck.isLogin) {
    throw new HttpError(
      503,
      '当前账号的 Bilibili Cookie 无效或已过期，请在 Cookie 管理中重新扫码获取',
      'bilibili_login_invalid',
    )
  }

  let mixinKey = loginCheck.mixinKey
  try {
    if (!mixinKey) {
      mixinKey = await getWbiMixinKey(userCookie)
    }

    const firstPage = await requestWithRetry(() =>
      getUserVideos(mid, userCookie, mixinKey, 1, pageSize, 'pubdate'),
    )
    if (!firstPage || typeof firstPage !== 'object') {
      throw new Error('UP 主视频接口返回格式异常')
    }
    if (firstPage.is_risk) {
      throw new Error('Bilibili 返回风控提示，请稍后重试')
    }

    let pageInfo = {}
    if (firstPage.page && typeof firstPage.page === 'object') {
      pageInfo = firstPage.page
    }
    const totalResults = Number(pageInfo.count || 0)
    const totalPages = Math.max(1, Math.ceil(totalResults / pageSize))

    const remainingPages = []
    for (let pageNumber = 2; pageNumber <= totalPages; pageNumber += 1) {
      remainingPages.push(pageNumber)
    }

    const extraPages = await runConcurrently(
      remainingPages,
      workers,
      async (pageNumber) =>
        requestWithRetry(() =>
          getUserVideos(mid, userCookie, mixinKey, pageNumber, pageSize, 'pubdate'),
        ),
    )

    const allPages = [firstPage, ...extraPages]
    const items = []
    const seenBvids = new Set()

    for (const data of allPages) {
      if (!data || typeof data !== 'object') {
        continue
      }
      if (data.is_risk) {
        throw new Error('Bilibili 返回风控提示，请稍后重试')
      }
      const listObj = data.list
      if (!listObj || typeof listObj !== 'object' || !Array.isArray(listObj.vlist)) {
        continue
      }
      for (const item of listObj.vlist) {
        const bvid = String((item && item.bvid) || '').trim()
        if (!bvid || seenBvids.has(bvid)) {
          continue
        }
        seenBvids.add(bvid)
        items.push(item)
      }
    }

    if (items.length === 0) {
      throw new HttpError(
        502,
        `UP 主 ${mid} 没有公开视频，或该 MID 不存在`,
        'up_empty',
      )
    }

    const firstItem = items[0]
    const firstBvid = String(firstItem.bvid || '').trim()
    let firstInfoPromise = Promise.resolve(null)
    if (firstBvid) {
      firstInfoPromise = fetchVideoInfoSafely(firstBvid, userCookie)
    }
    const [followerCount, firstInfo] = await Promise.all([
      fetchFollowerCountSafely(mid, userCookie),
      firstInfoPromise,
    ])

    const owner = (firstInfo && firstInfo.owner) || {}
    const upName = cleanHtmlText(owner.name || firstItem.author || '')
    const faceUrl = normalizeUrl(owner.face || firstItem.upic || firstItem.face || '')

    const rows = []
    for (let index = 0; index < items.length; index += 1) {
      const item = items[index]
      let videoInfo = null
      if (index === 0 && firstInfo) {
        videoInfo = firstInfo
      }
      const row = parseUserVideoRow(item, videoInfo, followerCount)
      row.up_face = faceUrl
      row.mid = mid
      if (!row.author && upName) {
        row.author = upName
      }
      rows.push(row)
    }

    let total = rows.length
    if (totalResults > 0) {
      total = totalResults
    }

    return {
      ok: true,
      mid,
      up_name: upName,
      face_url: faceUrl,
      follower_count: Number(followerCount || 0),
      total,
      videos: rows,
    }
  } catch (error) {
    if (error instanceof HttpError) {
      throw error
    }
    throw new HttpError(502, `B 站 UP 主视频采集失败：${error.message}`, 'up_crawl_failed')
  }
}
