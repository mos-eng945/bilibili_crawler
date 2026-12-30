/**
 * Bilibili Web API 客户端与 WBI 签名工具（纯 JS，基于 Node 原生 fetch）。
 */

import crypto from 'node:crypto'
import path from 'node:path'
import { HttpError } from '../errors.js'
import { sleep, throwIfAborted } from './common.js'

export const API_BASE = 'https://api.bilibili.com'
export const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
export const REQUEST_TIMEOUT_MS = 20000
export const COMMENT_WEB_LOCATION = 1315875
export const DANMAKU_SEGMENT_SECONDS = 360
export const DANMAKU_SEGMENT_MS = DANMAKU_SEGMENT_SECONDS * 1000
export const DANMAKU_WEB_LOCATION = 1315873

// Bilibili WBI 签名使用的字符重排表
const MIXIN_KEY_ENC_TAB = [
  46, 47, 18, 2, 53, 8, 23, 32, 15, 50, 10, 31, 58, 3, 45, 35,
  27, 43, 5, 49, 33, 9, 42, 19, 29, 28, 14, 39, 12, 38, 41, 13,
  37, 48, 7, 16, 24, 55, 40, 61, 26, 17, 0, 1, 60, 51, 30, 4,
  22, 25, 54, 21, 56, 59, 6, 63, 57, 62, 11, 36, 20, 34, 44, 52,
]

const WBI_KEY_TTL_MS = 1800 * 1000
const FOLLOWER_COUNT_TTL_MS = 600 * 1000

/** @type {Map<string, { mixinKey: string, expiresAt: number }>} */
const wbiKeyCache = new Map()
/** @type {Map<string, { followerCount: number, expiresAt: number }>} */
const followerCountCache = new Map()

/**
 * 自适应限速器：正常时高吞吐放行，遇到风控或限流自动退避并逐步恢复。
 */
class AdaptiveRateLimiter {
  constructor(initialIntervalMs = 0, maxIntervalMs = 1500) {
    this.intervalMs = initialIntervalMs
    this.maxIntervalMs = maxIntervalMs
    this.nextAllowedTime = 0
    this.successStreak = 0
  }

  /**
   * 在需要限速时等待到允许发请求的时刻。
   * @param {AbortSignal | null | undefined} [signal]
   */
  async acquire(signal = null) {
    throwIfAborted(signal)
    if (this.intervalMs <= 0) {
      return
    }

    const now = Date.now()
    let waitMs = 0
    if (now < this.nextAllowedTime) {
      waitMs = this.nextAllowedTime - now
      this.nextAllowedTime += this.intervalMs
    } else {
      this.nextAllowedTime = now + this.intervalMs
    }

    if (waitMs > 0) {
      await sleep(waitMs, signal)
    }
  }

  /**
   * 连续成功后逐步降低退避间隔。
   */
  recordSuccess() {
    if (this.intervalMs <= 0) {
      return
    }
    this.successStreak += 1
    if (this.successStreak >= 10) {
      this.intervalMs = this.intervalMs * 0.7
      if (this.intervalMs < 20) {
        this.intervalMs = 0
      }
      this.successStreak = 0
    }
  }

  /**
   * 遇到 412/429/风控时提高请求间隔。
   */
  recordRateLimit() {
    this.successStreak = 0
    if (this.intervalMs <= 0) {
      this.intervalMs = 150
    } else {
      this.intervalMs = Math.min(this.intervalMs * 2, this.maxIntervalMs)
    }
    this.nextAllowedTime = Date.now() + this.intervalMs
  }
}

const rateLimiter = new AdaptiveRateLimiter()

/**
 * 清空 WBI 密钥和粉丝数内存缓存。
 */
export function clearApiCaches() {
  wbiKeyCache.clear()
  followerCountCache.clear()
}

/**
 * 生成 Cookie 摘要用于缓存键。
 * @param {string} cookie
 * @returns {string}
 */
function hashCookie(cookie) {
  return crypto.createHash('sha256').update(String(cookie || ''), 'utf-8').digest('hex')
}

/**
 * 从 URL 中提取无后缀文件名（等同于 Python Path(urlparse(url).path).stem）。
 * @param {string} rawUrl
 * @returns {string}
 */
function extractUrlStem(rawUrl) {
  if (!rawUrl) {
    return ''
  }
  try {
    const parsed = new URL(rawUrl)
    return path.posix.parse(parsed.pathname).name
  } catch {
    return ''
  }
}

/**
 * 从 nav 响应中提取并缓存 WBI mixin_key。
 * @param {string} cookie
 * @param {Record<string, any>} navData
 * @returns {string | null}
 */
function cacheWbiMixinKey(cookie, navData) {
  const wbiImg = (navData && navData.wbi_img) || {}
  const imgKey = extractUrlStem(String(wbiImg.img_url || ''))
  const subKey = extractUrlStem(String(wbiImg.sub_url || ''))

  if (!imgKey || !subKey) {
    return null
  }

  const rawKey = imgKey + subKey
  let mixinKey = ''
  for (const index of MIXIN_KEY_ENC_TAB) {
    if (index < rawKey.length) {
      mixinKey += rawKey[index]
    }
  }
  mixinKey = mixinKey.slice(0, 32)
  if (!mixinKey) {
    return null
  }

  wbiKeyCache.set(hashCookie(cookie), {
    mixinKey,
    expiresAt: Date.now() + WBI_KEY_TTL_MS,
  })
  return mixinKey
}

/**
 * 读取未过期的 WBI mixin_key 缓存。
 * @param {string} cookie
 * @returns {string | null}
 */
function getCachedWbiMixinKey(cookie) {
  const cached = wbiKeyCache.get(hashCookie(cookie))
  if (!cached) {
    return null
  }
  if (Date.now() >= cached.expiresAt) {
    return null
  }
  return cached.mixinKey
}

/**
 * 组合超时信号与外部取消信号。
 * @param {AbortSignal | null | undefined} signal
 * @param {number} timeoutMs
 * @returns {AbortSignal}
 */
function createRequestSignal(signal, timeoutMs) {
  const timeoutSignal = AbortSignal.timeout(timeoutMs)
  if (!signal) {
    return timeoutSignal
  }
  return AbortSignal.any([signal, timeoutSignal])
}

/**
 * 发送 GET 请求到 Bilibili 接口，返回状态码与原始字节。
 * @param {string} url
 * @param {string} cookie
 * @param {{ accept?: string, signal?: AbortSignal | null, timeoutMs?: number }} [options]
 * @returns {Promise<{ status: number, body: Buffer }>}
 */
export async function requestBytes(url, cookie, options = {}) {
  const signal = options.signal || null
  let accept = 'application/json, text/plain, */*'
  if (typeof options.accept === 'string' && options.accept) {
    accept = options.accept
  }
  let timeoutMs = REQUEST_TIMEOUT_MS
  if (typeof options.timeoutMs === 'number' && options.timeoutMs > 0) {
    timeoutMs = options.timeoutMs
  }

  await rateLimiter.acquire(signal)

  let response
  try {
    response = await fetch(url, {
      method: 'GET',
      headers: {
        Cookie: String(cookie || ''),
        'User-Agent': USER_AGENT,
        Referer: 'https://www.bilibili.com/',
        Accept: accept,
      },
      signal: createRequestSignal(signal, timeoutMs),
    })
  } catch (error) {
    if (signal && signal.aborted) {
      throw new HttpError(409, '分析已停止', 'cancelled')
    }
    throw new Error(`请求失败：${url} (${error.message})`)
  }

  const arrayBuffer = await response.arrayBuffer()
  const body = Buffer.from(arrayBuffer)
  const status = response.status

  if (status === 412 || status === 429) {
    rateLimiter.recordRateLimit()
  }

  if (status >= 400) {
    const errorText = body.toString('utf-8').slice(0, 500)
    throw new Error(`请求失败：HTTP ${status}\n${errorText}`)
  }

  rateLimiter.recordSuccess()
  return { status, body }
}

/**
 * 请求 Bilibili JSON 接口并返回 data 字段。
 * @param {string} url
 * @param {string} cookie
 * @param {AbortSignal | null | undefined} [signal]
 * @returns {Promise<Record<string, any>>}
 */
export async function requestJson(url, cookie, signal = null) {
  const { status, body } = await requestBytes(url, cookie, { signal })
  let parsed
  try {
    parsed = JSON.parse(body.toString('utf-8'))
  } catch (error) {
    throw new Error(`请求或解析失败：HTTP ${status} ${url} (${error.message})`)
  }

  const code = parsed.code
  if (code !== 0) {
    if (code === -412 || code === -509 || code === -799) {
      rateLimiter.recordRateLimit()
    }
    throw new Error(`Bilibili 接口返回错误：code=${code} message=${parsed.message}`)
  }

  if (parsed.data && typeof parsed.data === 'object') {
    return parsed.data
  }
  return {}
}

/**
 * 检查 Cookie 是否包含基本登录凭据并在线校验登录态，同时预热 WBI mixin_key。
 * @param {string} cookie
 * @param {AbortSignal | null | undefined} [signal]
 * @returns {Promise<{ isLogin: boolean, mixinKey: string | null }>}
 */
export async function checkLoginAndWarmWbi(cookie, signal = null) {
  const trimmed = String(cookie || '').trim()
  if (!trimmed || !trimmed.includes('SESSDATA=')) {
    return { isLogin: false, mixinKey: null }
  }

  try {
    const navData = await requestJson(`${API_BASE}/x/web-interface/nav`, trimmed, signal)
    const isLogin = Boolean(navData && navData.isLogin)
    const mixinKey = cacheWbiMixinKey(trimmed, navData)
    return { isLogin, mixinKey }
  } catch (error) {
    if (error instanceof HttpError && error.code === 'cancelled') {
      throw error
    }
    return { isLogin: false, mixinKey: null }
  }
}

/**
 * 获取 32 位 WBI mixin_key（带进程级短期缓存）。
 * @param {string} cookie
 * @param {AbortSignal | null | undefined} [signal]
 * @returns {Promise<string>}
 */
export async function getWbiMixinKey(cookie, signal = null) {
  const cached = getCachedWbiMixinKey(cookie)
  if (cached) {
    return cached
  }

  const navData = await requestJson(`${API_BASE}/x/web-interface/nav`, cookie, signal)
  const mixinKey = cacheWbiMixinKey(cookie, navData)
  if (!mixinKey) {
    throw new Error('无法取得 WBI 密钥，登录状态无效')
  }
  return mixinKey
}

/**
 * 生成 WBI 签名查询字符串。
 * @param {Record<string, unknown>} params
 * @param {string} mixinKey
 * @returns {string}
 */
export function signWbiParams(params, mixinKey) {
  const signedParams = {
    ...params,
    wts: Math.floor(Date.now() / 1000),
  }

  const sortedKeys = Object.keys(signedParams).sort()
  const searchParams = new URLSearchParams()
  for (const key of sortedKeys) {
    const value = signedParams[key]
    if (value !== undefined && value !== null) {
      searchParams.append(key, String(value))
    }
  }

  const query = searchParams.toString()
  const wRid = crypto.createHash('md5').update(`${query}${mixinKey}`, 'utf-8').digest('hex')
  return `${query}&w_rid=${wRid}`
}

/**
 * 拼装需要 WBI 签名的完整 URL。
 * @param {string} apiPath
 * @param {Record<string, unknown>} params
 * @param {string} mixinKey
 * @returns {string}
 */
export function buildWbiUrl(apiPath, params, mixinKey) {
  return `${API_BASE}${apiPath}?${signWbiParams(params, mixinKey)}`
}

/**
 * 请求需要 WBI 签名的 JSON 接口。
 * @param {string} apiPath
 * @param {Record<string, unknown>} params
 * @param {string} cookie
 * @param {string} mixinKey
 * @param {AbortSignal | null | undefined} [signal]
 */
export async function requestWbiJson(apiPath, params, cookie, mixinKey, signal = null) {
  const url = buildWbiUrl(apiPath, params, mixinKey)
  return requestJson(url, cookie, signal)
}

/**
 * 获取单个视频基础信息。
 * @param {string} bvid
 * @param {string} cookie
 * @param {AbortSignal | null | undefined} [signal]
 */
export async function getVideoInfo(bvid, cookie, signal = null) {
  const query = new URLSearchParams({ bvid }).toString()
  return requestJson(`${API_BASE}/x/web-interface/view?${query}`, cookie, signal)
}

/**
 * 获取 UP 主粉丝数（带短期内存缓存）。
 * @param {number | string} mid
 * @param {string} cookie
 * @param {AbortSignal | null | undefined} [signal]
 * @returns {Promise<number>}
 */
export async function getUpFollowerCount(mid, cookie, signal = null) {
  const cacheKey = String(mid)
  const cached = followerCountCache.get(cacheKey)
  if (cached && Date.now() < cached.expiresAt) {
    return cached.followerCount
  }

  const query = new URLSearchParams({ vmid: cacheKey }).toString()
  const data = await requestJson(`${API_BASE}/x/relation/stat?${query}`, cookie, signal)
  const followerCount = Number(data.follower || 0)
  followerCountCache.set(cacheKey, {
    followerCount,
    expiresAt: Date.now() + FOLLOWER_COUNT_TTL_MS,
  })
  return followerCount
}

/**
 * 按关键词搜索视频。
 * @param {string} keyword
 * @param {string} cookie
 * @param {string} mixinKey
 * @param {number} [page]
 * @param {number} [pageSize]
 * @param {AbortSignal | null | undefined} [signal]
 */
export async function searchVideos(
  keyword,
  cookie,
  mixinKey,
  page = 1,
  pageSize = 50,
  signal = null,
) {
  const trimmed = String(keyword || '').trim()
  if (!trimmed) {
    throw new Error('搜索关键词不能为空')
  }

  const data = await requestWbiJson(
    '/x/web-interface/wbi/search/type',
    {
      search_type: 'video',
      keyword: trimmed,
      page,
      page_size: pageSize,
    },
    cookie,
    mixinKey,
    signal,
  )

  if (data.v_voucher && !data.result) {
    rateLimiter.recordRateLimit()
    throw new Error('搜索触发 Bilibili 风控（v_voucher），请降低并发后重试')
  }

  return data
}

/**
 * 按 UP 主 MID 分页获取公开视频。
 * @param {number} mid
 * @param {string} cookie
 * @param {string} mixinKey
 * @param {number} [page]
 * @param {number} [pageSize]
 * @param {string} [order]
 * @param {AbortSignal | null | undefined} [signal]
 */
export async function getUserVideos(
  mid,
  cookie,
  mixinKey,
  page = 1,
  pageSize = 50,
  order = 'pubdate',
  signal = null,
) {
  const numericMid = Number(mid)
  if (!Number.isInteger(numericMid) || numericMid <= 0) {
    throw new Error('UP 主 MID 必须大于 0')
  }

  return requestWbiJson(
    '/x/space/wbi/arc/search',
    {
      mid: numericMid,
      pn: page,
      ps: pageSize,
      order,
    },
    cookie,
    mixinKey,
    signal,
  )
}

/**
 * 获取指定分 P 的字幕轨道列表。
 * @param {string} bvid
 * @param {number | string} cid
 * @param {string} cookie
 * @param {string} mixinKey
 * @param {AbortSignal | null | undefined} [signal]
 */
export async function getPlayerSubtitles(bvid, cid, cookie, mixinKey, signal = null) {
  const data = await requestWbiJson(
    '/x/player/wbi/v2',
    { bvid, cid },
    cookie,
    mixinKey,
    signal,
  )
  const subtitle = (data && data.subtitle) || {}
  if (Array.isArray(subtitle.subtitles)) {
    return subtitle.subtitles
  }
  if (Array.isArray(subtitle.list)) {
    return subtitle.list
  }
  return []
}

/**
 * 下载字幕正文 JSON。
 * @param {string} rawUrl
 * @param {string} cookie
 * @param {AbortSignal | null | undefined} [signal]
 */
export async function downloadSubtitleJson(rawUrl, cookie, signal = null) {
  let url = String(rawUrl || '').trim()
  if (url.startsWith('//')) {
    url = `https:${url}`
  }

  const { body } = await requestBytes(url, cookie, { signal })
  try {
    return JSON.parse(body.toString('utf-8'))
  } catch (error) {
    throw new Error(`字幕文件解析失败：${url} (${error.message})`)
  }
}

/**
 * 请求一页一级评论（WBI 游标分页）。
 * @param {number | string} oid
 * @param {Record<string, any>} cursor
 * @param {string} cookie
 * @param {string} mixinKey
 * @param {number} mode
 * @param {number} pageSize
 * @param {AbortSignal | null | undefined} [signal]
 */
export async function fetchCommentPage(
  oid,
  cursor,
  cookie,
  mixinKey,
  mode,
  pageSize,
  signal = null,
) {
  const paginationReply = (cursor && cursor.pagination_reply) || {}
  const nextOffset = paginationReply.next_offset || ''
  let nextCursor = 0
  if (cursor && cursor.next !== undefined && cursor.next !== null) {
    nextCursor = cursor.next
  }

  const params = {
    oid,
    type: 1,
    mode,
    next: nextCursor,
    ps: pageSize,
    pagination_str: JSON.stringify({ offset: nextOffset }),
    plat: 1,
    web_location: COMMENT_WEB_LOCATION,
  }

  return requestWbiJson('/x/v2/reply/wbi/main', params, cookie, mixinKey, signal)
}

/**
 * 请求一个弹幕分段，返回 Protobuf 原始字节。
 * @param {number | string} oid
 * @param {number | string} aid
 * @param {number} segmentIndex
 * @param {string} cookie
 * @param {string} mixinKey
 * @param {AbortSignal | null | undefined} [signal]
 * @returns {Promise<Buffer>}
 */
export async function fetchDanmakuSegment(
  oid,
  aid,
  segmentIndex,
  cookie,
  mixinKey,
  signal = null,
) {
  const params = {
    type: 1,
    oid,
    pid: aid,
    segment_index: segmentIndex,
    pull_mode: 1,
    ps: (segmentIndex - 1) * DANMAKU_SEGMENT_MS,
    pe: segmentIndex * DANMAKU_SEGMENT_MS,
    web_location: DANMAKU_WEB_LOCATION,
  }

  const url = buildWbiUrl('/x/v2/dm/wbi/web/seg.so', params, mixinKey)
  const { status, body } = await requestBytes(url, cookie, { signal })
  if (status === 304) {
    return Buffer.alloc(0)
  }
  return body
}
