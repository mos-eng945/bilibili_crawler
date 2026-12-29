import { pinia, useAuthStore } from '@/stores'
import { buildQuery, encodeBvid, requestApi } from './client'

function resolveOptionalToken(options = {}) {
  if (typeof options.token === 'string' && options.token.trim()) {
    return options.token.trim()
  }

  const authStore = useAuthStore(pinia)
  if (typeof authStore.token === 'string' && authStore.token.trim()) {
    return authStore.token.trim()
  }

  return ''
}

export async function getCategories(options = {}) {
  return requestApi('/api/categories', { signal: options.signal })
}

// filters 使用后端字段名：category_id、keyword、page、page_size、sort_by。
export async function getVideos(filters = {}, options = {}) {
  const query = buildQuery({
    category_id: filters.category_id,
    keyword: filters.keyword,
    page: filters.page,
    page_size: filters.page_size,
    sort_by: filters.sort_by,
  })

  return requestApi(`/api/videos${query}`, { signal: options.signal })
}

// MID 可以传入数字或数字字符串；字符串可避免大整数精度丢失。
export async function getUpVideos(mid, options = {}) {
  if (typeof mid === 'number' && !Number.isSafeInteger(mid)) {
    throw new Error('请输入有效的 UP 主 MID；大整数请使用字符串')
  }

  let upId = ''
  if (mid !== undefined && mid !== null) {
    upId = String(mid).trim()
  }

  if (!/^\d+$/.test(upId)) {
    throw new Error('请输入有效的 UP 主 MID')
  }

  let query = ''
  if (options.refresh || options.force) {
    query = buildQuery({ refresh: 'true' })
  }

  return requestApi(`/api/up/${upId}/videos${query}`, {
    token: resolveOptionalToken(options),
    signal: options.signal,
  })
}

// payload 支持 query、category_id、limit、page、weights 和 filters。
// 默认匿名查询；显式传入 options.token 时，后端会记录该用户的搜索历史。
export async function recommendVideos(payload, options = {}) {
  return requestApi('/api/recommend', {
    method: 'POST',
    body: payload,
    token: resolveOptionalToken(options),
    signal: options.signal,
  })
}

// 按 BV 号查询视频详情，返回视频信息、UP 主名称和标签。
export async function getVideo(bvid, options = {}) {
  const videoId = encodeBvid(bvid)
  return requestApi(`/api/videos/${videoId}`, {
    signal: options.signal,
  })
}

export async function getVideoComments(bvid, options = {}) {
  const videoId = encodeBvid(bvid)
  let cursor = 0
  if (options.cursor !== undefined && options.cursor !== null) {
    cursor = options.cursor
  }

  const query = buildQuery({
    cursor,
    limit: 20,
    keyword: options.keyword,
  })
  return requestApi(`/api/videos/${videoId}/comments${query}`, {
    signal: options.signal,
  })
}

export async function getVideoDanmaku(bvid, options = {}) {
  const videoId = encodeBvid(bvid)
  let cursor = 0
  if (options.cursor !== undefined && options.cursor !== null) {
    cursor = options.cursor
  }

  const query = buildQuery({
    cursor,
    limit: 50,
    cid: options.cid,
    sort_by: options.sortBy,
    keyword: options.keyword,
  })
  return requestApi(`/api/videos/${videoId}/danmaku${query}`, {
    signal: options.signal,
  })
}

export async function getVideoSubtitles(bvid, options = {}) {
  const videoId = encodeBvid(bvid)
  return requestApi(`/api/videos/${videoId}/subtitles`, {
    signal: options.signal,
  })
}

export async function getVideoAnalysis(bvid, options = {}) {
  const videoId = encodeBvid(bvid)
  return requestApi(`/api/videos/${videoId}/analysis`, {
    signal: options.signal,
  })
}

// 基于数据库内已采集的视频数据执行或重算分析（不触发外部爬取，无需 Cookie）。
export async function runVideoAnalysis(bvid, options = {}) {
  const videoId = encodeBvid(bvid)
  const query = buildQuery({ query: options.query })
  return requestApi(`/api/videos/${videoId}/analysis${query}`, {
    method: 'POST',
    token: resolveOptionalToken(options),
    signal: options.signal,
  })
}

// 纯只读获取视频完整数据；传入 query 时后端同时计算该视频的匹配度分。
export async function getVideoFull(bvid, options = {}) {
  const videoId = encodeBvid(bvid)
  const query = buildQuery({ query: options.query })
  return requestApi(`/api/videos/${videoId}/full${query}`, {
    signal: options.signal,
  })
}

export async function stopVideoAnalysis(bvid, options = {}) {
  const videoId = encodeBvid(bvid)
  return requestApi(`/api/videos/${videoId}/analysis/stop`, {
    method: 'POST',
    token: resolveOptionalToken(options),
  })
}

export async function stopVideoCrawl(bvid, options = {}) {
  const videoId = encodeBvid(bvid)
  return requestApi(`/api/videos/${videoId}/crawl/stop`, {
    method: 'POST',
    token: resolveOptionalToken(options),
  })
}

export async function crawlVideoAll(bvid, options = {}) {
  const videoId = encodeBvid(bvid)
  return requestApi(`/api/videos/${videoId}/crawl`, {
    method: 'POST',
    token: resolveOptionalToken(options),
    signal: options.signal,
  })
}

export async function crawlVideoInfo(bvid, options = {}) {
  const videoId = encodeBvid(bvid)
  let asyncRest = ''
  if (options.asyncRest === true) {
    asyncRest = 'true'
  }
  const query = buildQuery({ async_rest: asyncRest })
  return requestApi(`/api/videos/${videoId}/crawl/info${query}`, {
    method: 'POST',
    token: resolveOptionalToken(options),
    signal: options.signal,
  })
}

export async function crawlVideoComments(bvid, options = {}) {
  const videoId = encodeBvid(bvid)
  return requestApi(`/api/videos/${videoId}/crawl/comments`, {
    method: 'POST',
    token: resolveOptionalToken(options),
    signal: options.signal,
  })
}

export async function crawlVideoDanmaku(bvid, options = {}) {
  const videoId = encodeBvid(bvid)
  return requestApi(`/api/videos/${videoId}/crawl/danmaku`, {
    method: 'POST',
    token: resolveOptionalToken(options),
    signal: options.signal,
  })
}

export async function crawlVideoSubtitles(bvid, options = {}) {
  const videoId = encodeBvid(bvid)
  return requestApi(`/api/videos/${videoId}/crawl/subtitles`, {
    method: 'POST',
    token: resolveOptionalToken(options),
    signal: options.signal,
  })
}
