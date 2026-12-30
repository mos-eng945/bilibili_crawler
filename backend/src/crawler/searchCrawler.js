/**
 * Bilibili 关键词视频搜索采集模块（纯 JS）。
 * 支持并发抓取多页结果，并在遇到风控时共享冷却时间与快速中止未开始页。
 */

import { HttpError } from '../errors.js'
import {
  checkLoginAndWarmWbi,
  getWbiMixinKey,
  searchVideos,
} from './bilibiliApi.js'
import {
  cleanHtmlText,
  formatPublishedAt,
  isNonRetryableError,
  isRateLimitError,
  normalizeUrl,
  parseDurationSeconds,
  sleep,
} from './common.js'

const DEFAULT_SEARCH_WORKERS = 2
const MAX_SEARCH_WORKERS = 3
const DEFAULT_MAX_PAGES = 10
const MAX_SEARCH_PAGES = 20
const SEARCH_PAGE_ATTEMPTS = 3
const RATE_LIMIT_BASE_DELAY_MS = 1500
const RATE_LIMIT_MAX_DELAY_MS = 5000

/**
 * 安全转换非负整数。
 * @param {unknown} value
 * @returns {number}
 */
function toInt(value) {
  const parsed = Number.parseInt(String(value || 0), 10)
  if (Number.isNaN(parsed)) {
    return 0
  }
  return parsed
}

/**
 * 抓取单页搜索结果并在多个并发任务间共享风控冷却时间。
 */
class SearchPageFetcher {
  /**
   * @param {string} keyword
   * @param {string} cookie
   * @param {string} mixinKey
   * @param {number} pageSize
   */
  constructor(keyword, cookie, mixinKey, pageSize) {
    this.keyword = keyword
    this.cookie = cookie
    this.mixinKey = mixinKey
    this.pageSize = pageSize
    this.blockedUntil = 0
  }

  async waitForGate() {
    while (true) {
      const waitMs = this.blockedUntil - Date.now()
      if (waitMs <= 0) {
        return
      }
      await sleep(Math.min(waitMs, 500))
    }
  }

  blockAllWorkers(delayMs) {
    const targetTime = Date.now() + delayMs
    if (targetTime > this.blockedUntil) {
      this.blockedUntil = targetTime
    }
  }

  /**
   * @param {number} pageNumber
   */
  async fetch(pageNumber) {
    for (let attempt = 1; attempt <= SEARCH_PAGE_ATTEMPTS; attempt += 1) {
      await this.waitForGate()
      try {
        return await searchVideos(
          this.keyword,
          this.cookie,
          this.mixinKey,
          pageNumber,
          this.pageSize,
        )
      } catch (error) {
        if (isNonRetryableError(error) || attempt === SEARCH_PAGE_ATTEMPTS) {
          throw error
        }

        if (isRateLimitError(error)) {
          const baseDelay = RATE_LIMIT_BASE_DELAY_MS * Math.pow(2, attempt - 1)
          const clampedDelay = Math.min(RATE_LIMIT_MAX_DELAY_MS, baseDelay)
          const jitter = 150 + Math.random() * 300
          this.blockAllWorkers(clampedDelay + jitter)
        } else {
          const jitter = Math.random() * 200
          await sleep(350 * attempt + jitter)
        }
      }
    }

    throw new Error('搜索分页请求重试失败')
  }
}

/**
 * 并发抓取多个搜索页；遇到风控错误时停止领取后续排队页。
 * @param {SearchPageFetcher} fetcher
 * @param {number[]} pageNumbers
 * @param {number} workers
 */
async function fetchPagesConcurrently(fetcher, pageNumbers, workers) {
  const results = new Array(pageNumbers.length)
  let nextIndex = 0
  let firstError = null
  let stopQueue = false

  let workerCount = Math.trunc(Number(workers) || 1)
  if (workerCount < 1) {
    workerCount = 1
  }
  if (workerCount > pageNumbers.length) {
    workerCount = pageNumbers.length
  }

  async function runWorker() {
    while (true) {
      if (stopQueue) {
        return
      }
      const currentIndex = nextIndex
      if (currentIndex >= pageNumbers.length) {
        return
      }
      nextIndex += 1

      try {
        results[currentIndex] = await fetcher.fetch(pageNumbers[currentIndex])
      } catch (error) {
        if (firstError === null) {
          firstError = error
        }
        if (isRateLimitError(error)) {
          stopQueue = true
          return
        }
      }
    }
  }

  const runners = []
  for (let index = 0; index < workerCount; index += 1) {
    runners.push(runWorker())
  }
  await Promise.all(runners)

  if (firstError !== null) {
    throw firstError
  }

  return results
}

/**
 * 把原始搜索视频条目转换为后端推荐服务使用的标准对象。
 * @param {Record<string, any>} rawItem
 */
function normalizeSearchItem(rawItem) {
  const bvid = String(rawItem.bvid || '').trim()
  const rawTags = rawItem.tag || rawItem.tags || ''
  const tags = []
  for (const part of String(rawTags).split(',')) {
    const trimmed = part.trim()
    if (trimmed) {
      tags.push(trimmed)
    }
  }

  return {
    bvid,
    title: cleanHtmlText(rawItem.title || ''),
    description: cleanHtmlText(rawItem.description || ''),
    mid: toInt(rawItem.mid),
    up_name: cleanHtmlText(rawItem.author || ''),
    partition_name: String(rawItem.typename || rawItem.tname || ''),
    tags,
    duration_seconds: parseDurationSeconds(rawItem.duration || rawItem.length),
    cover_url: normalizeUrl(rawItem.pic || rawItem.cover || ''),
    view_count: toInt(rawItem.play),
    like_count: toInt(rawItem.like),
    comment_count: toInt(rawItem.review),
    favorite_count: toInt(rawItem.favorites),
    danmaku_count: toInt(rawItem.video_review),
    published_at: formatPublishedAt(rawItem.pubdate),
  }
}

/**
 * 抓取关键词的全部 B 站视频搜索结果（上限受 maxPages 限制）。
 * @param {string} rawKeyword
 * @param {string} userCookie
 * @param {{ pageSize?: number, workers?: number, maxPages?: number }} [options]
 */
export async function fetchAllBilibiliSearchVideos(rawKeyword, userCookie, options = {}) {
  const keyword = String(rawKeyword || '').trim()
  if (!keyword) {
    throw new HttpError(400, '搜索关键词不能为空')
  }

  let pageSize = 50
  if (typeof options.pageSize === 'number' && options.pageSize >= 1 && options.pageSize <= 50) {
    pageSize = Math.trunc(options.pageSize)
  }

  let workers = DEFAULT_SEARCH_WORKERS
  if (typeof options.workers === 'number') {
    workers = Math.max(1, Math.min(Math.trunc(options.workers), MAX_SEARCH_WORKERS))
  }

  let maxPages = DEFAULT_MAX_PAGES
  if (typeof options.maxPages === 'number') {
    maxPages = Math.max(1, Math.min(Math.trunc(options.maxPages), MAX_SEARCH_PAGES))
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

    const fetcher = new SearchPageFetcher(keyword, userCookie, mixinKey, pageSize)
    const firstData = await fetcher.fetch(1)
    const pageResults = [firstData]

    let total = toInt(firstData.numResults)
    let numPages = toInt(firstData.numPages)
    let computedPages = 1
    if (total > 0) {
      computedPages = Math.ceil(total / pageSize)
    }
    let totalPages = Math.max(numPages, computedPages)
    totalPages = Math.max(1, Math.min(totalPages, maxPages))

    const remainingPages = []
    for (let pageNumber = 2; pageNumber <= totalPages; pageNumber += 1) {
      remainingPages.push(pageNumber)
    }

    if (remainingPages.length > 0) {
      const workerCount = Math.max(1, Math.min(workers, remainingPages.length))
      const extraPages = await fetchPagesConcurrently(fetcher, remainingPages, workerCount)
      for (const pageData of extraPages) {
        pageResults.push(pageData)
      }
    }

    const items = []
    const seenBvids = new Set()

    for (const data of pageResults) {
      if (!data || typeof data !== 'object') {
        continue
      }
      const pageTotal = toInt(data.numResults)
      if (pageTotal > 0) {
        total = pageTotal
      }
      const pageNumPages = toInt(data.numPages)
      if (pageNumPages > 0) {
        numPages = pageNumPages
      }

      let rawItems = []
      if (Array.isArray(data.result)) {
        rawItems = data.result
      }
      for (const rawItem of rawItems) {
        if (!rawItem || typeof rawItem !== 'object') {
          continue
        }
        const normalized = normalizeSearchItem(rawItem)
        if (!normalized.bvid || seenBvids.has(normalized.bvid)) {
          continue
        }
        seenBvids.add(normalized.bvid)
        items.push(normalized)
      }
    }

    return {
      ok: true,
      keyword,
      page: 1,
      page_size: pageSize,
      total,
      num_pages: numPages,
      pages_fetched: pageResults.length,
      has_more: false,
      items,
    }
  } catch (error) {
    if (error instanceof HttpError) {
      throw error
    }
    throw new HttpError(502, `B 站关键词搜索失败：${error.message}`, 'search_failed')
  }
}
