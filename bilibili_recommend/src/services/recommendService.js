/**
 * 推荐搜索结果缓存表管理、分类匹配、热度评分和数据库分页查询服务。
 */

import { formatDateTime, getPool } from '../db.js'
import { HttpError } from '../errors.js'
import { fetchAllBilibiliSearchVideos } from './pythonBridge.js'
import { calculatePopularity, roundNumber } from './videoService.js'

let searchTableLockChain = Promise.resolve()

/**
 * 对 recommend_search_videos 的表替换操作加进程内串行锁，避免并发覆盖冲突。
 * @template T
 * @param {() => Promise<T>} task
 * @returns {Promise<T>}
 */
async function withSearchTableLock(task) {
  const previous = searchTableLockChain
  let releaseCurrent
  const currentDone = new Promise((resolve) => {
    releaseCurrent = resolve
  })
  searchTableLockChain = previous.then(() => currentDone)

  await previous
  try {
    return await task()
  } finally {
    releaseCurrent()
  }
}

/**
 * 把外部搜索结果中的计数字段安全转换为整数。
 * @param {unknown} value
 * @returns {number}
 */
function toPlainInt(value) {
  const parsed = Number.parseInt(String(value || 0), 10)
  if (Number.isNaN(parsed)) {
    return 0
  }
  return parsed
}

/**
 * 按分类关键词与 B 站分区判断在线搜索结果是否属于指定学习方向。
 * @param {Record<string, any>} item
 * @param {string} categoryId
 * @param {Array<Record<string, any>>} categories
 * @returns {boolean}
 */
export function searchItemMatchesCategory(item, categoryId, categories) {
  if (!categoryId || categoryId === 'other') {
    return true
  }

  let target = null
  for (const category of categories) {
    if (category.id === categoryId) {
      target = category
      break
    }
  }

  if (!target) {
    return true
  }

  let tagsText = ''
  if (Array.isArray(item.tags)) {
    tagsText = item.tags.join(' ')
  }

  const text = [
    item.title || '',
    item.description || '',
    item.partition_name || '',
    tagsText,
  ]
    .join(' ')
    .toLowerCase()

  if (Array.isArray(target.keywords)) {
    for (const keyword of target.keywords) {
      if (text.includes(String(keyword).toLowerCase())) {
        return true
      }
    }
  }

  const partition = item.partition_name || ''
  if (
    partition &&
    Array.isArray(target.bilibili_partitions) &&
    target.bilibili_partitions.includes(partition)
  ) {
    return true
  }

  return false
}

/**
 * 为全部 B 站搜索结果计算基础热度、综合分和分类标识。
 * @param {Array<Record<string, any>>} items
 * @param {Array<Record<string, any>>} categories
 */
export async function scoreSearchItems(items, categories) {
  const bvids = []
  for (const item of items) {
    if (item && item.bvid) {
      bvids.push(item.bvid)
    }
  }

  /** @type {Map<string, { sentiment: number, comment_quality: number }>} */
  const scoreMap = new Map()
  if (bvids.length > 0) {
    const db = getPool()
    const placeholders = bvids.map(() => '?').join(', ')
    const [scoreRows] = await db.execute(
      `SELECT bvid, sentiment, comment_quality FROM video_scores WHERE bvid IN (${placeholders})`,
      bvids,
    )
    if (Array.isArray(scoreRows)) {
      for (const row of scoreRows) {
        scoreMap.set(row.bvid, {
          sentiment: Number(row.sentiment || 0.0),
          comment_quality: Number(row.comment_quality || 0.0),
        })
      }
    }
  }

  const scoredRows = []
  for (let index = 0; index < items.length; index += 1) {
    const item = items[index]
    const bvid = item.bvid || ''
    if (!bvid) {
      continue
    }

    const durationSeconds = toPlainInt(item.duration_seconds)
    const viewCount = toPlainInt(item.view_count)
    const likeCount = toPlainInt(item.like_count)
    const favoriteCount = toPlainInt(item.favorite_count)
    const danmakuCount = toPlainInt(item.danmaku_count)

    const popularity = calculatePopularity(
      viewCount,
      likeCount,
      favoriteCount,
      danmakuCount,
    )

    let sentiment = 0.0
    let commentQuality = 0.0
    const scoreRow = scoreMap.get(bvid)
    if (scoreRow) {
      sentiment = scoreRow.sentiment
      commentQuality = scoreRow.comment_quality
    }

    const comprehensiveScore =
      0.4 * popularity + 0.3 * sentiment + 0.3 * commentQuality

    const categoryIds = []
    for (const category of categories) {
      const catId = category.id || ''
      if (!catId || catId === 'other') {
        continue
      }
      if (searchItemMatchesCategory(item, catId, categories)) {
        categoryIds.push(catId)
      }
    }
    if (categoryIds.length === 0) {
      categoryIds.push('other')
    }

    let tagsText = ''
    if (Array.isArray(item.tags)) {
      tagsText = item.tags.join(',')
    }

    scoredRows.push({
      bilibili_order: index,
      bvid,
      title: item.title || '',
      description: item.description || '',
      mid: toPlainInt(item.mid),
      up_name: item.up_name || '',
      partition_name: item.partition_name || '',
      tags: tagsText,
      duration_seconds: durationSeconds,
      cover_url: item.cover_url || '',
      view_count: viewCount,
      like_count: likeCount,
      favorite_count: favoriteCount,
      danmaku_count: danmakuCount,
      published_at: item.published_at || '',
      popularity: roundNumber(popularity, 6),
      sentiment: roundNumber(sentiment, 6),
      comment_quality: roundNumber(commentQuality, 6),
      comprehensive_score: comprehensiveScore,
      category_ids: `,${categoryIds.join(',')},`,
    })
  }

  return scoredRows
}

/**
 * 关键词变化时抓取全部搜索结果，并在单个数据库事务中替换 recommend_search_videos。
 * @param {string} keyword
 * @param {Array<Record<string, any>>} categories
 * @returns {Promise<boolean>}
 */
export async function replaceSearchTableIfNeeded(keyword, categories) {
  return withSearchTableLock(async () => {
    const db = getPool()
    const [activeRows] = await db.execute(
      'SELECT query_keyword FROM recommend_search_videos LIMIT 1',
    )
    if (Array.isArray(activeRows) && activeRows.length > 0) {
      if (activeRows[0].query_keyword === keyword) {
        return false
      }
    }

    const result = await fetchAllBilibiliSearchVideos(keyword)
    let rawItems = []
    if (Array.isArray(result.items)) {
      rawItems = result.items
    }

    const scoredRows = await scoreSearchItems(rawItems, categories)
    const createdAt = formatDateTime(new Date())

    const connection = await db.getConnection()
    try {
      await connection.beginTransaction()
      await connection.execute('DELETE FROM recommend_search_videos')

      if (scoredRows.length > 0) {
        const insertSql = `INSERT INTO recommend_search_videos (
          query_keyword, bilibili_order, bvid, title, description, mid,
          up_name, partition_name, tags, duration_seconds, cover_url,
          view_count, like_count, favorite_count, danmaku_count,
          published_at, popularity, sentiment, comment_quality,
          comprehensive_score, category_ids, created_at
        ) VALUES ?`

        const values = []
        for (const row of scoredRows) {
          values.push([
            keyword,
            row.bilibili_order,
            row.bvid,
            row.title,
            row.description,
            row.mid,
            row.up_name,
            row.partition_name,
            row.tags,
            row.duration_seconds,
            row.cover_url,
            row.view_count,
            row.like_count,
            row.favorite_count,
            row.danmaku_count,
            row.published_at,
            row.popularity,
            row.sentiment,
            row.comment_quality,
            row.comprehensive_score,
            row.category_ids,
            createdAt,
          ])
        }

        await connection.query(insertSql, [values])
      }

      await connection.commit()
      return true
    } catch (error) {
      await connection.rollback()
      throw new HttpError(500, `搜索结果写入数据库失败：${error.message}`)
    } finally {
      connection.release()
    }
  })
}

/**
 * 在数据库中对当前关键词的全部结果进行筛选、排序和分页。
 * @param {Record<string, any>} payload
 * @param {string} keyword
 */
export async function querySearchTable(payload, keyword) {
  const db = getPool()
  const whereClauses = ['query_keyword = ?']
  const params = [keyword]

  if (payload.category_id && payload.category_id !== 'other') {
    whereClauses.push('category_ids LIKE ?')
    params.push(`%,${payload.category_id},%`)
  }

  const filters = payload.filters
  if (filters.duration_min !== null) {
    whereClauses.push('duration_seconds >= ?')
    params.push(filters.duration_min)
  }
  if (filters.duration_max !== null) {
    whereClauses.push('duration_seconds <= ?')
    params.push(filters.duration_max)
  }

  const whereSql = whereClauses.join(' AND ')

  const [countRows] = await db.execute(
    `SELECT COUNT(*) AS total FROM recommend_search_videos WHERE ${whereSql}`,
    params,
  )
  const total = Number(countRows[0].total || 0)

  let orderBySql = 'bilibili_order ASC'
  if (filters.sort_by === 'view') {
    orderBySql = 'view_count DESC, bilibili_order ASC'
  } else if (filters.sort_by === 'time') {
    orderBySql = 'published_at DESC, bilibili_order ASC'
  } else if (filters.sort_by === 'popularity') {
    orderBySql = 'popularity DESC, bilibili_order ASC'
  } else if (filters.sort_by === 'score') {
    orderBySql = 'comprehensive_score DESC, bilibili_order ASC'
  }

  const offset = (payload.page - 1) * payload.limit
  const limit = payload.limit

  const [rows] = await db.execute(
    `SELECT bvid, title, up_name, cover_url, view_count, published_at,
            popularity, sentiment, comment_quality, comprehensive_score
     FROM recommend_search_videos
     WHERE ${whereSql}
     ORDER BY ${orderBySql}
     LIMIT ${limit} OFFSET ${offset}`,
    params,
  )

  const recommendations = []
  if (Array.isArray(rows)) {
    for (const row of rows) {
      const score = roundNumber(Number(row.comprehensive_score || 0), 4)
      recommendations.push({
        bvid: row.bvid,
        title: row.title || '',
        up_name: row.up_name || '',
        cover_url: row.cover_url || '',
        view_count: Number(row.view_count || 0),
        published_at: row.published_at || '',
        comprehensive_score: score,
        score,
        detail: {
          popularity: roundNumber(Number(row.popularity || 0), 4),
          sentiment: roundNumber(Number(row.sentiment || 0), 4),
          comment_quality: roundNumber(Number(row.comment_quality || 0), 4),
        },
      })
    }
  }

  let numPages = 0
  if (total > 0) {
    numPages = Math.ceil(total / payload.limit)
  }

  return {
    total,
    num_pages: numPages,
    page: payload.page,
    page_size: payload.limit,
    has_more: payload.page * payload.limit < total,
    recommendations,
  }
}
