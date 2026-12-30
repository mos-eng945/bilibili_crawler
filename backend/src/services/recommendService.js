/**
 * 推荐搜索结果缓存表管理、分类匹配、热度评分和数据库分页查询服务。
 */

import { getPrisma } from '../db.js'
import { HttpError } from '../errors.js'
import { requireActiveUserCookie } from './cookieService.js'
import { fetchAllBilibiliSearchVideos } from '../crawler/searchCrawler.js'
import { createRunningTask, finishTask } from './taskService.js'
import { roundNumber } from './videoService.js'

/** @type {Map<string, Promise<unknown>>} */
const searchTableLockChains = new Map()

/**
 * 计算推荐关键词结果的综合评分。
 * 五项指标都直接来自 B 站关键词搜索接口，不依赖 video_scores。
 * 播放、评论和弹幕按对数归一化，点赞和收藏按互动率归一化。
 * @param {Record<string, unknown>} item
 * @returns {number}
 */
export function calculateSearchComprehensiveScore(item) {
  const view = Math.max(0, Number.parseInt(String(item.view_count || 0), 10) || 0)
  const like = Math.max(0, Number.parseInt(String(item.like_count || 0), 10) || 0)
  const comment = Math.max(
    0,
    Number.parseInt(String(item.comment_count || 0), 10) || 0,
  )
  const favorite = Math.max(
    0,
    Number.parseInt(String(item.favorite_count || 0), 10) || 0,
  )
  const danmaku = Math.max(
    0,
    Number.parseInt(String(item.danmaku_count || 0), 10) || 0,
  )

  const viewScore = Math.min(Math.log10(view + 1) / 6.0, 1.0)
  const likeScore =
    view > 0 ? Math.min((like / view) * 40, 1.0) : 0
  const commentScore = Math.min(Math.log10(comment + 1) / 3.0, 1.0)
  const favoriteScore =
    view > 0 ? Math.min((favorite / view) * 20, 1.0) : 0
  const danmakuScore = Math.min(Math.log10(danmaku + 1) / 4.0, 1.0)

  return (
    0.35 * viewScore +
    0.20 * likeScore +
    0.10 * commentScore +
    0.20 * favoriteScore +
    0.15 * danmakuScore
  )
}

/**
 * 按 userId 对 recommend_search_videos 的表替换操作加进程内串行锁，不同用户互不阻塞。
 * @template T
 * @param {number} userId
 * @param {() => Promise<T>} task
 * @returns {Promise<T>}
 */
async function withSearchTableLock(userId, task) {
  const lockKey = String(userId)
  const previous = searchTableLockChains.get(lockKey) || Promise.resolve()
  let releaseCurrent
  const currentDone = new Promise((resolve) => {
    releaseCurrent = resolve
  })
  const chained = previous.then(() => currentDone)
  searchTableLockChains.set(lockKey, chained)

  await previous
  try {
    return await task()
  } finally {
    releaseCurrent()
    if (searchTableLockChains.get(lockKey) === chained) {
      searchTableLockChains.delete(lockKey)
    }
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
 * 为全部 B 站搜索结果计算热度和分类标识。
 * @param {Array<Record<string, any>>} items
 * @param {Array<Record<string, any>>} categories
 */
export async function scoreSearchItems(items, categories) {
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
    const commentCount = toPlainInt(item.comment_count)
    const favoriteCount = toPlainInt(item.favorite_count)
    const danmakuCount = toPlainInt(item.danmaku_count)

    const comprehensiveScore = calculateSearchComprehensiveScore({
      view_count: viewCount,
      like_count: likeCount,
      comment_count: commentCount,
      favorite_count: favoriteCount,
      danmaku_count: danmakuCount,
    })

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
      comment_count: commentCount,
      favorite_count: favoriteCount,
      danmaku_count: danmakuCount,
      published_at: item.published_at || '',
      sentiment: 0.0,
      comment_quality: 0.0,
      comprehensive_score: comprehensiveScore,
      category_ids: `,${categoryIds.join(',')},`,
    })
  }

  return scoredRows
}

/**
 * 关键词变化（或强制重采）时抓取全部搜索结果，并在单个数据库事务中仅替换当前用户的 recommend_search_videos 记录。
 * @param {string} keyword
 * @param {Array<Record<string, any>>} categories
 * @param {number | null} [userId]
 * @param {{ force?: boolean }} [options]
 * @returns {Promise<boolean>}
 */
export async function replaceSearchTableIfNeeded(keyword, categories, userId = null, options = {}) {
  if (userId === null || userId === undefined) {
    throw new HttpError(401, '请先登录后再使用推荐搜索')
  }

  const force = Boolean(options && options.force)

  return withSearchTableLock(userId, async () => {
    const prisma = getPrisma()
    const ownerId = BigInt(userId)
    if (!force) {
      const activeRow = await prisma.recommendSearchVideo.findFirst({
        where: { user_id: ownerId },
        select: { query_keyword: true },
      })
      if (activeRow && activeRow.query_keyword === keyword) {
        return false
      }
    }

    const userCookie = await requireActiveUserCookie(userId)
    const taskId = await createRunningTask({
      userId,
      bvid: keyword.slice(0, 32),
      taskType: 'crawl_recommend',
      message: `正在采集推荐搜索：${keyword}`,
    })

    let result
    let scoredRows
    try {
      result = await fetchAllBilibiliSearchVideos(keyword, userCookie)
      let rawItems = []
      if (Array.isArray(result.items)) {
        rawItems = result.items
      }

      scoredRows = await scoreSearchItems(rawItems, categories)
      const createdAt = new Date()

      await prisma.$transaction(async (tx) => {
        await tx.recommendSearchVideo.deleteMany({
          where: { user_id: ownerId },
        })

        if (scoredRows.length > 0) {
          const data = []
          for (const row of scoredRows) {
            data.push({
              user_id: ownerId,
              query_keyword: keyword,
              bilibili_order: row.bilibili_order,
              bvid: row.bvid,
              title: row.title,
              description: row.description,
              mid: BigInt(row.mid),
              up_name: row.up_name,
              partition_name: row.partition_name,
              tags: row.tags,
              duration_seconds: row.duration_seconds,
              cover_url: row.cover_url,
              view_count: BigInt(row.view_count),
              like_count: BigInt(row.like_count),
              comment_count: BigInt(row.comment_count),
              favorite_count: BigInt(row.favorite_count),
              danmaku_count: BigInt(row.danmaku_count),
              published_at: row.published_at,
              sentiment: row.sentiment,
              comment_quality: row.comment_quality,
              comprehensive_score: row.comprehensive_score,
              category_ids: row.category_ids,
              created_at: createdAt,
            })
          }

          await tx.recommendSearchVideo.createMany({ data })
        }
      })

      await finishTask(taskId, {
        status: 'succeeded',
        message: `推荐搜索「${keyword}」采集完成，共 ${scoredRows.length} 条`,
      })
      return true
    } catch (error) {
      let errText = '推荐搜索采集失败'
      if (error && typeof error.detail === 'string' && error.detail) {
        errText = error.detail
      } else if (error && typeof error.message === 'string' && error.message) {
        errText = error.message
      }
      await finishTask(taskId, {
        status: 'failed',
        message: `推荐搜索「${keyword}」采集失败`,
        errorMessage: errText,
      }).catch(() => {})
      if (error instanceof HttpError) {
        throw error
      }
      throw new HttpError(500, `搜索结果写入数据库失败：${error.message}`)
    }
  })
}

/**
 * 在数据库中对当前用户、当前关键词的全部结果进行筛选、排序和分页。
 * @param {Record<string, any>} payload
 * @param {string} keyword
 * @param {number} userId
 */
export async function querySearchTable(payload, keyword, userId) {
  const prisma = getPrisma()
  const where = {
    user_id: BigInt(userId),
    query_keyword: keyword,
  }

  if (payload.category_id && payload.category_id !== 'other') {
    where.category_ids = {
      contains: `,${payload.category_id},`,
    }
  }

  const filters = payload.filters
  const durationFilter = {}
  if (filters.duration_min !== null) {
    durationFilter.gte = filters.duration_min
  }
  if (filters.duration_max !== null) {
    durationFilter.lte = filters.duration_max
  }
  if (Object.keys(durationFilter).length > 0) {
    where.duration_seconds = durationFilter
  }

  let orderBy = [{ bilibili_order: 'asc' }]
  if (filters.sort_by === 'view') {
    orderBy = [{ view_count: 'desc' }, { bilibili_order: 'asc' }]
  } else if (filters.sort_by === 'time') {
    orderBy = [{ published_at: 'desc' }, { bilibili_order: 'asc' }]
  } else if (filters.sort_by === 'score') {
    orderBy = [{ comprehensive_score: 'desc' }, { bilibili_order: 'asc' }]
  }

  const offset = (payload.page - 1) * payload.limit
  const limit = payload.limit

  const [total, rows] = await Promise.all([
    prisma.recommendSearchVideo.count({ where }),
    prisma.recommendSearchVideo.findMany({
      where,
      orderBy,
      skip: offset,
      take: limit,
      select: {
        bvid: true,
        title: true,
        up_name: true,
        cover_url: true,
        view_count: true,
        published_at: true,
        comprehensive_score: true,
      },
    }),
  ])

  const recommendations = []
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
    })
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
