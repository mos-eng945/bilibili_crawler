/**
 * 单视频采集模块（纯 JS）：视频信息、一级评论、弹幕（Protobuf）、字幕。
 * 所有采集结果直接以结构化对象返回内存，不再落盘临时 CSV/JSON 文件。
 */

import { HttpError } from '../errors.js'
import {
  checkLoginAndWarmWbi,
  DANMAKU_SEGMENT_SECONDS,
  downloadSubtitleJson,
  fetchCommentPage,
  fetchDanmakuSegment,
  getPlayerSubtitles,
  getUpFollowerCount,
  getVideoInfo,
  getWbiMixinKey,
} from './bilibiliApi.js'
import {
  formatChinaTime,
  formatMilliseconds,
  formatPublishedAt,
  isAbortError,
  normalizeUrl,
  requestWithRetry,
  runConcurrently,
  throwIfAborted,
  zoneName,
} from './common.js'
import { decodeDmSegMobileReply } from './dmProto.js'

const BVID_PATTERN = /^BV[0-9A-Za-z]{10}$/
const VALID_PARTS = new Set(['info', 'comments', 'danmaku', 'subtitles'])

const COMMENT_MODE_TIME = 2
const COMMENT_PAGE_SIZE = 30
const DANMAKU_SEGMENT_WORKERS = 4
const DANMAKU_PAGE_WORKERS = 3
const MAX_CONSECUTIVE_DM_FAILURES = 3
const SUBTITLE_PAGE_WORKERS = 4

/**
 * 规范化评论文本为单行内容。
 * @param {unknown} value
 * @returns {string}
 */
function normalizeCommentText(value) {
  let text = String(value || '')
  text = text.replace(/\u0000/g, '')
  text = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n')
  text = text.replace(/[^\S\n]+/g, ' ')
  text = text.replace(/\n+/g, '\\n')
  return text.trim()
}

/**
 * 提取评论图片地址。
 * @param {Record<string, any>} content
 * @returns {string[]}
 */
function parseCommentImageUrls(content) {
  let pictures = []
  if (content && Array.isArray(content.pictures)) {
    pictures = content.pictures
  }
  const urls = []
  for (const item of pictures) {
    if (!item || typeof item !== 'object') {
      continue
    }
    const url = normalizeUrl(item.img_src)
    if (url) {
      urls.push(url)
    }
  }
  return urls
}

/**
 * 把单条评论原始 JSON 转成标准化记录。
 * @param {Record<string, any>} comment
 */
function parseCommentRow(comment) {
  const member = (comment && comment.member) || {}
  const levelInfo = member.level_info || {}
  const vip = member.vip || {}
  const content = (comment && comment.content) || {}
  const replyControl = (comment && comment.reply_control) || {}

  let ipLocation = normalizeCommentText(replyControl.location || '')
  if (ipLocation.startsWith('IP属地：')) {
    ipLocation = ipLocation.slice('IP属地：'.length).trim()
  } else if (ipLocation.startsWith('IP属地:')) {
    ipLocation = ipLocation.slice('IP属地:'.length).trim()
  }

  const imageUrls = parseCommentImageUrls(content)

  return {
    rpid: comment.rpid,
    mid: comment.mid,
    user_name: normalizeCommentText(member.uname || ''),
    user_level: levelInfo.current_level || 0,
    sex: normalizeCommentText(member.sex || ''),
    vip: vip.vipStatus || 0,
    message: normalizeCommentText(content.message || ''),
    ctime_text: formatChinaTime(comment.ctime),
    like: comment.like || 0,
    reply_count: comment.count || 0,
    state: comment.state || 0,
    ip_location: ipLocation,
    image_urls: imageUrls.join('|'),
  }
}

/**
 * 构建标准化视频基础信息对象。
 * @param {Record<string, any>} rawInfo
 * @param {number} followerCount
 */
function buildVideoInfoPayload(rawInfo, followerCount) {
  const stat = rawInfo.stat || {}
  const owner = rawInfo.owner || {}
  let rawPages = []
  if (Array.isArray(rawInfo.pages)) {
    rawPages = rawInfo.pages
  }

  const pages = []
  for (const page of rawPages) {
    pages.push({
      page: page.page || 0,
      cid: page.cid || 0,
      part: page.part || '',
      duration: page.duration || 0,
    })
  }

  return {
    bvid: rawInfo.bvid || '',
    aid: rawInfo.aid || 0,
    mid: owner.mid || 0,
    title: rawInfo.title || '',
    description: rawInfo.desc || '',
    cover_url: normalizeUrl(rawInfo.pic || ''),
    published_at: formatPublishedAt(rawInfo.pubdate),
    created_at: formatPublishedAt(rawInfo.ctime),
    duration_seconds: rawInfo.duration || 0,
    videos: rawInfo.videos || 0,
    tid: rawInfo.tid || 0,
    partition: zoneName(rawInfo.tid),
    up_name: owner.name || '',
    up_face: normalizeUrl(owner.face || ''),
    up_follower_count: Number(followerCount || 0),
    view: stat.view || 0,
    like: stat.like || 0,
    coin: stat.coin || 0,
    favorite: stat.favorite || 0,
    reply: stat.reply || 0,
    share: stat.share || 0,
    danmaku: stat.danmaku || 0,
    pages,
  }
}

/**
 * 按 WBI 游标分页采集视频的全部一级评论。
 * @param {Record<string, any>} rawInfo
 * @param {string} cookie
 * @param {string} mixinKey
 * @param {AbortSignal | null} signal
 */
async function crawlComments(rawInfo, cookie, mixinKey, signal) {
  const oid = rawInfo.aid
  if (!oid) {
    throw new Error(`视频 ${rawInfo.bvid || ''} 没有返回 aid`)
  }

  let cursor = {}
  let pageNumber = 0
  const collectedRows = []
  const seenRpids = new Set()

  while (true) {
    throwIfAborted(signal)
    const data = await requestWithRetry(
      () => fetchCommentPage(oid, cursor, cookie, mixinKey, COMMENT_MODE_TIME, COMMENT_PAGE_SIZE, signal),
      { signal },
    )
    pageNumber += 1

    const replies = []
    if (pageNumber === 1 && Array.isArray(data.top_replies)) {
      for (const item of data.top_replies) {
        replies.push(item)
      }
    }
    if (Array.isArray(data.replies)) {
      for (const item of data.replies) {
        replies.push(item)
      }
    }

    for (const rawComment of replies) {
      if (!rawComment || typeof rawComment !== 'object') {
        continue
      }
      const parsed = parseCommentRow(rawComment)
      const rpidKey = String(parsed.rpid || '')
      if (!rpidKey || seenRpids.has(rpidKey)) {
        continue
      }
      seenRpids.add(rpidKey)
      collectedRows.push(parsed)
    }

    cursor = (data && data.cursor) || {}
    const isEnd = Boolean(cursor.is_end)
    const paginationReply = cursor.pagination_reply || {}
    const nextOffset = paginationReply.next_offset

    if (isEnd || !nextOffset) {
      break
    }
  }

  collectedRows.sort((left, right) => {
    const leftTime = String(left.ctime_text || '')
    const rightTime = String(right.ctime_text || '')
    if (leftTime < rightTime) {
      return 1
    }
    if (leftTime > rightTime) {
      return -1
    }
    return 0
  })

  return collectedRows
}

/**
 * 采集单个分 P 的全部弹幕。
 * @param {Record<string, any>} rawInfo
 * @param {Record<string, any>} pageInfo
 * @param {string} cookie
 * @param {string} mixinKey
 * @param {AbortSignal | null} signal
 */
async function crawlDanmakuForPage(rawInfo, pageInfo, cookie, mixinKey, signal) {
  const pageNumber = pageInfo.page || 1
  const cid = pageInfo.cid
  const aid = rawInfo.aid
  const duration = Number(pageInfo.duration || rawInfo.duration || 0)

  if (!cid) {
    return []
  }
  if (!aid) {
    throw new Error(`视频信息缺少 aid，无法采集弹幕：${rawInfo.bvid || ''}`)
  }
  if (!Number.isFinite(duration) || duration <= 0) {
    throw new Error(`P${pageNumber} 缺少有效时长，无法计算弹幕分段`)
  }

  const totalSegments = Math.ceil(duration / DANMAKU_SEGMENT_SECONDS)
  const segmentIndices = []
  for (let idx = 1; idx <= totalSegments; idx += 1) {
    segmentIndices.push(idx)
  }

  const segmentResults = await runConcurrently(
    segmentIndices,
    DANMAKU_SEGMENT_WORKERS,
    async (segmentIndex) => {
      try {
        const raw = await requestWithRetry(
          () => fetchDanmakuSegment(cid, aid, segmentIndex, cookie, mixinKey, signal),
          { signal },
        )
        return { raw, error: null }
      } catch (error) {
        if (isAbortError(error)) {
          throw error
        }
        return { raw: null, error }
      }
    },
    signal,
  )

  const rows = []
  const seenKeys = new Set()
  let consecutiveFailures = 0

  for (const item of segmentResults) {
    if (item.error) {
      consecutiveFailures += 1
      if (consecutiveFailures >= MAX_CONSECUTIVE_DM_FAILURES) {
        throw new Error(`P${pageNumber} 连续 ${consecutiveFailures} 段弹幕请求失败：${item.error.message}`)
      }
      continue
    }

    consecutiveFailures = 0
    if (!item.raw || item.raw.byteLength === 0) {
      continue
    }

    const elems = decodeDmSegMobileReply(item.raw)
    for (const elem of elems) {
      const idText = elem.idStr || String(elem.id)
      const dedupeKey = `${idText}|${elem.progress}|${elem.content}`
      if (seenKeys.has(dedupeKey)) {
        continue
      }
      seenKeys.add(dedupeKey)
      rows.push({
        id: idText,
        cid,
        time_text: formatMilliseconds(elem.progress),
        weight: elem.weight,
        content: elem.content,
        hash: elem.midHash,
        send_time: formatChinaTime(elem.ctime),
        pool: elem.pool,
      })
    }
  }

  return rows
}

/**
 * 采集视频所有分 P 的弹幕。
 * @param {Record<string, any>} rawInfo
 * @param {string} cookie
 * @param {string} mixinKey
 * @param {AbortSignal | null} signal
 */
async function crawlDanmaku(rawInfo, cookie, mixinKey, signal) {
  let pages = []
  if (Array.isArray(rawInfo.pages)) {
    pages = rawInfo.pages
  }
  if (pages.length === 0) {
    return []
  }

  const perPageRows = await runConcurrently(
    pages,
    DANMAKU_PAGE_WORKERS,
    async (pageInfo) => crawlDanmakuForPage(rawInfo, pageInfo, cookie, mixinKey, signal),
    signal,
  )

  const merged = []
  for (const pageRows of perPageRows) {
    for (const row of pageRows) {
      merged.push(row)
    }
  }
  return merged
}

/**
 * 采集单个分 P 的所有字幕轨道。
 * @param {string} bvid
 * @param {Record<string, any>} pageInfo
 * @param {string} cookie
 * @param {string} mixinKey
 * @param {AbortSignal | null} signal
 */
async function crawlSubtitlesForPage(bvid, pageInfo, cookie, mixinKey, signal) {
  const pageNumber = pageInfo.page || 1
  const cid = pageInfo.cid
  const part = pageInfo.part || ''
  if (!cid) {
    return []
  }

  const subtitleItems = await requestWithRetry(
    () => getPlayerSubtitles(bvid, cid, cookie, mixinKey, signal),
    { signal },
  )
  if (!Array.isArray(subtitleItems) || subtitleItems.length === 0) {
    return []
  }

  const tracks = []
  for (const item of subtitleItems) {
    throwIfAborted(signal)
    const subtitleUrl = item && item.subtitle_url
    if (!subtitleUrl) {
      continue
    }
    const subtitleData = await requestWithRetry(
      () => downloadSubtitleJson(subtitleUrl, cookie, signal),
      { signal },
    )
    tracks.push({
      bvid,
      cid,
      page: pageNumber,
      part,
      language: item.lan || '',
      language_name: item.lan_doc || '',
      subtitle: subtitleData,
    })
  }

  return tracks
}

/**
 * 采集视频所有分 P 的字幕。
 * @param {Record<string, any>} rawInfo
 * @param {string} cookie
 * @param {string} mixinKey
 * @param {AbortSignal | null} signal
 */
async function crawlSubtitles(rawInfo, cookie, mixinKey, signal) {
  const bvid = rawInfo.bvid || ''
  let pages = []
  if (Array.isArray(rawInfo.pages)) {
    pages = rawInfo.pages
  }
  if (pages.length === 0) {
    return []
  }

  const perPageTracks = await runConcurrently(
    pages,
    SUBTITLE_PAGE_WORKERS,
    async (pageInfo) => crawlSubtitlesForPage(bvid, pageInfo, cookie, mixinKey, signal),
    signal,
  )

  const merged = []
  for (const tracks of perPageTracks) {
    for (const track of tracks) {
      merged.push(track)
    }
  }
  return merged
}

/**
 * 采集单个视频的指定数据类别（纯 JS 内存执行）。
 * @param {string} rawBvid
 * @param {string[]} parts
 * @param {string} userCookie
 * @param {AbortSignal | null | undefined} [signal]
 */
export async function crawlVideoData(rawBvid, parts, userCookie, signal = null) {
  const bvid = String(rawBvid || '').trim()
  if (!BVID_PATTERN.test(bvid)) {
    throw new HttpError(400, `BV 号格式错误：${bvid}`, 'invalid_bvid')
  }

  const uniqueParts = Array.from(new Set(parts))
  for (const part of uniqueParts) {
    if (!VALID_PARTS.has(part)) {
      throw new HttpError(400, `不支持的采集类型：${part}`)
    }
  }

  throwIfAborted(signal)

  const loginStarted = Date.now()
  const loginCheck = await checkLoginAndWarmWbi(userCookie, signal)
  if (!loginCheck.isLogin) {
    throw new HttpError(
      503,
      '当前账号的 Bilibili Cookie 无效或已过期，请在 Cookie 管理中重新扫码获取',
      'bilibili_login_invalid',
    )
  }
  const loginSeconds = Math.round((Date.now() - loginStarted) / 10) / 100

  let mixinKey = loginCheck.mixinKey
  const contentParts = []
  for (const part of uniqueParts) {
    if (part !== 'info') {
      contentParts.push(part)
    }
  }

  const infoStarted = Date.now()
  let rawInfo
  let followerCount = 0
  try {
    rawInfo = await requestWithRetry(
      () => getVideoInfo(bvid, userCookie, signal),
      { signal },
    )
    let ownerMid = 0
    if (rawInfo && rawInfo.owner && rawInfo.owner.mid) {
      ownerMid = rawInfo.owner.mid
    }
    if (ownerMid) {
      try {
        followerCount = await requestWithRetry(
          () => getUpFollowerCount(ownerMid, userCookie, signal),
          { signal, attempts: 3 },
        )
      } catch (error) {
        if (isAbortError(error)) {
          throw error
        }
        followerCount = 0
      }
    }
  } catch (error) {
    if (error instanceof HttpError) {
      throw error
    }
    throw new HttpError(502, `视频信息采集失败：${error.message}`, 'crawl_failed')
  }

  const infoPayload = buildVideoInfoPayload(rawInfo, followerCount)
  const infoSeconds = Math.round((Date.now() - infoStarted) / 10) / 100

  if (contentParts.length > 0 && !mixinKey) {
    try {
      mixinKey = await getWbiMixinKey(userCookie, signal)
    } catch (error) {
      if (error instanceof HttpError) {
        throw error
      }
      throw new HttpError(502, `获取 WBI 签名密钥失败：${error.message}`, 'crawl_failed')
    }
  }

  const partsData = {
    info: {
      data: infoPayload,
      elapsed_seconds: infoSeconds,
    },
  }
  const errors = []

  if (contentParts.length > 0) {
    const tasks = contentParts.map(async (part) => {
      const partStarted = Date.now()
      try {
        if (part === 'comments') {
          const rows = await crawlComments(rawInfo, userCookie, mixinKey, signal)
          return {
            part,
            data: {
              rows,
              elapsed_seconds: Math.round((Date.now() - partStarted) / 10) / 100,
            },
            error: null,
          }
        }
        if (part === 'danmaku') {
          const rows = await crawlDanmaku(rawInfo, userCookie, mixinKey, signal)
          return {
            part,
            data: {
              rows,
              saved: rows.length,
              elapsed_seconds: Math.round((Date.now() - partStarted) / 10) / 100,
            },
            error: null,
          }
        }
        if (part === 'subtitles') {
          const tracks = await crawlSubtitles(rawInfo, userCookie, mixinKey, signal)
          return {
            part,
            data: {
              tracks,
              elapsed_seconds: Math.round((Date.now() - partStarted) / 10) / 100,
            },
            error: null,
          }
        }
        return { part, data: null, error: null }
      } catch (error) {
        if (isAbortError(error)) {
          throw new HttpError(409, '分析已停止', 'cancelled')
        }
        return {
          part,
          data: null,
          error: {
            part,
            error: error.message || String(error),
            elapsed_seconds: Math.round((Date.now() - partStarted) / 10) / 100,
          },
        }
      }
    })

    const results = await Promise.all(tasks)
    for (const item of results) {
      if (item.error) {
        errors.push(item.error)
      } else if (item.data !== null) {
        partsData[item.part] = item.data
      }
    }
  }

  return {
    ok: true,
    bvid,
    parts: partsData,
    errors,
    timings: {
      login_seconds: loginSeconds,
      info_seconds: infoSeconds,
    },
  }
}
