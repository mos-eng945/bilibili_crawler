/**
 * 视频采集结果入库、UP 主入库、分析写库与相关度向量缓存服务（全部通过 Prisma 操控 MySQL）。
 */

import fs from 'node:fs'
import { loadCategoriesConfig } from '../config.js'
import { getPrisma } from '../db.js'
import { HttpError } from '../errors.js'
import {
  analyzeVideoContentInPython,
  computeRelevanceInPython,
  raiseIfCancelled,
  videoCancelKey,
} from './pythonBridge.js'

const INFO_WORDS = [
  '为什么', '怎么', '如何', '请问', '建议', '注意', '总结',
  '知识点', '公式', '概念', '讲解', '学到', '推导',
]
const QUESTION_WORDS = ['为什么', '怎么', '如何', '请问', '吗', '?', '？']
const SPAM_WORDS = ['加微信', '加群', 'QQ', '链接', 'http', '广告', '兼职']

/**
 * 安全转换为整数，失败返回 0。
 * @param {unknown} value
 * @returns {number}
 */
function toInt(value) {
  if (value === null || value === undefined || value === '') {
    return 0
  }
  const parsed = Number.parseInt(String(value).trim(), 10)
  if (Number.isNaN(parsed)) {
    return 0
  }
  return parsed
}

/**
 * 安全转换为 BigInt，失败返回 0n。
 * @param {unknown} value
 * @returns {bigint}
 */
function toBigInt(value) {
  if (value === null || value === undefined || value === '') {
    return 0n
  }
  const text = String(value).trim()
  if (!text) {
    return 0n
  }
  try {
    return BigInt(text)
  } catch {
    const parsed = Number.parseInt(text, 10)
    if (Number.isNaN(parsed)) {
      return 0n
    }
    return BigInt(parsed)
  }
}

/**
 * 把时间字符串解析为 Date 对象，失败返回 null。
 * @param {unknown} value
 * @returns {Date | null}
 */
function parseDateTime(value) {
  if (!value) {
    return null
  }
  const text = String(value).trim()
  if (!text) {
    return null
  }
  const normalized = text.replace(' ', 'T')
  const parsed = new Date(normalized)
  if (Number.isNaN(parsed.getTime())) {
    return null
  }
  return parsed
}

/**
 * 拆分逗号分隔的标签字符串。
 * @param {unknown} value
 * @returns {string[]}
 */
function splitTags(value) {
  if (!value) {
    return []
  }
  const parts = String(value).split(',')
  const tags = []
  for (const part of parts) {
    const trimmed = part.trim()
    if (trimmed) {
      tags.push(trimmed)
    }
  }
  return tags
}

/**
 * 完整解析 RFC-4180 CSV 文本（支持 UTF-8 BOM、双引号转义与字段内换行）。
 * @param {string} rawText
 * @returns {Array<Record<string, string>>}
 */
export function parseCsvText(rawText) {
  let text = rawText
  if (text.charCodeAt(0) === 0xfeff) {
    text = text.slice(1)
  }

  const rows = []
  let currentRow = []
  let currentField = ''
  let inQuotes = false

  for (let index = 0; index < text.length; index += 1) {
    const ch = text[index]

    if (inQuotes) {
      if (ch === '"') {
        if (index + 1 < text.length && text[index + 1] === '"') {
          currentField += '"'
          index += 1
        } else {
          inQuotes = false
        }
      } else {
        currentField += ch
      }
      continue
    }

    if (ch === '"') {
      inQuotes = true
    } else if (ch === ',') {
      currentRow.push(currentField)
      currentField = ''
    } else if (ch === '\r') {
      if (index + 1 < text.length && text[index + 1] === '\n') {
        index += 1
      }
      currentRow.push(currentField)
      rows.push(currentRow)
      currentRow = []
      currentField = ''
    } else if (ch === '\n') {
      currentRow.push(currentField)
      rows.push(currentRow)
      currentRow = []
      currentField = ''
    } else {
      currentField += ch
    }
  }

  if (currentField.length > 0 || currentRow.length > 0) {
    currentRow.push(currentField)
    rows.push(currentRow)
  }

  if (rows.length < 2) {
    return []
  }

  const headers = rows[0]
  const records = []
  for (let rowIndex = 1; rowIndex < rows.length; rowIndex += 1) {
    const cols = rows[rowIndex]
    if (cols.length === 1 && cols[0] === '') {
      continue
    }
    const obj = {}
    for (let colIndex = 0; colIndex < headers.length; colIndex += 1) {
      const key = headers[colIndex]
      if (colIndex < cols.length) {
        obj[key] = cols[colIndex]
      } else {
        obj[key] = ''
      }
    }
    records.push(obj)
  }

  return records
}

/**
 * 读取并解析 CSV 文件。
 * @param {string} filePath
 * @returns {Array<Record<string, string>>}
 */
function readCsvFile(filePath) {
  const rawText = fs.readFileSync(filePath, 'utf-8')
  return parseCsvText(rawText)
}

/**
 * 规范化 video_info.json 对象。
 * @param {Record<string, any>} data
 */
function normalizeInfoRow(data) {
  const bvid = String(data.bvid || '').trim()
  if (!bvid) {
    return null
  }
  const mid = toBigInt(data.mid)
  const video = {
    bvid,
    title: data.title || '',
    description: data.description || '',
    mid,
    published_at: parseDateTime(data.published_at),
    duration_seconds: toInt(data.duration_seconds),
    tid: toInt(data.tid),
    partition_name: data.partition || '',
    cover_url: data.cover_url || '',
    view_count: toBigInt(data.view),
    like_count: toBigInt(data.like),
    coin_count: toBigInt(data.coin),
    favorite_count: toBigInt(data.favorite),
    share_count: toBigInt(data.share),
    reply_count: toBigInt(data.reply),
    danmaku_count: toBigInt(data.danmaku),
  }
  const up = {
    mid,
    up_name: data.up_name || '',
    face_url: data.up_face || '',
    follower_count: toBigInt(data.up_follower_count),
  }
  return { video, up, tags: [] }
}

/**
 * 规范化搜索/UP 主视频列表行。
 * @param {Record<string, any>} row
 */
function normalizeListRow(row) {
  const bvid = String(row.bvid || '').trim()
  if (!bvid) {
    return null
  }
  const mid = toBigInt(row.mid)
  const upName = row.author || row.up_name || ''
  const video = {
    bvid,
    title: row.title || '',
    description: row.description || '',
    mid,
    published_at: parseDateTime(row.published_at),
    duration_seconds: toInt(row.duration_seconds),
    tid: toInt(row.tid),
    partition_name: row.partition || '',
    cover_url: row.cover_url || '',
    view_count: toBigInt(row.play_count || row.view_count),
    like_count: toBigInt(row.like || row.like_count),
    coin_count: toBigInt(row.coin || row.coin_count),
    favorite_count: toBigInt(row.favorite_count || row.favorite),
    share_count: toBigInt(row.share_count || row.share),
    reply_count: toBigInt(row.comment_count || row.reply_count || row.reply),
    danmaku_count: toBigInt(row.danmaku_count || row.danmaku),
  }
  const up = {
    mid,
    up_name: upName,
    face_url: row.up_face || '',
    follower_count: toBigInt(
      row.author_follower_count
        || row.up_follower_count
        || row.follower_count,
    ),
  }
  const tags = splitTags(row.tags)
  return { video, up, tags }
}

/**
 * 按批次并发执行异步任务，避免瞬时打开过多并发查询。
 * @template T
 * @param {T[]} items
 * @param {number} batchSize
 * @param {(item: T) => Promise<void>} worker
 */
async function runInBatches(items, batchSize, worker) {
  for (let start = 0; start < items.length; start += batchSize) {
    const slice = items.slice(start, start + batchSize)
    await Promise.all(slice.map((item) => worker(item)))
  }
}

/**
 * 把大数组按固定大小切片，避免单次 SQL IN / VALUES 参数过多。
 * @template T
 * @param {T[]} items
 * @param {number} chunkSize
 * @returns {T[][]}
 */
function chunkArray(items, chunkSize) {
  const chunks = []
  for (let start = 0; start < items.length; start += chunkSize) {
    chunks.push(items.slice(start, start + chunkSize))
  }
  return chunks
}

/**
 * Upsert 视频元数据。
 * @param {import('@prisma/client').PrismaClient} tx
 * @param {Record<string, any>} video
 */
async function upsertVideo(tx, video) {
  const { bvid, ...fields } = video
  await tx.video.upsert({
    where: { bvid },
    create: video,
    update: fields,
  })
}

/**
 * Upsert UP 主基础信息。
 * @param {import('@prisma/client').PrismaClient} tx
 * @param {Record<string, any>} up
 */
async function upsertUp(tx, up) {
  if (!up.mid || up.mid <= 0n) {
    return
  }
  await tx.upInfo.upsert({
    where: { mid: up.mid },
    create: up,
    update: {
      up_name: up.up_name,
      face_url: up.face_url,
      follower_count: up.follower_count,
    },
  })
}

/**
 * 写入视频标签（自动忽略重复标签）。
 * @param {import('@prisma/client').PrismaClient} tx
 * @param {string} bvid
 * @param {string[]} tags
 */
async function upsertTags(tx, bvid, tags) {
  if (!Array.isArray(tags) || tags.length === 0) {
    return
  }
  const data = []
  for (const tag of tags) {
    data.push({ bvid, tag })
  }
  await tx.videoTag.createMany({
    data,
    skipDuplicates: true,
  })
}

/**
 * 导入单个 video_info.json 文件。
 * @param {string} filePath
 * @param {import('@prisma/client').PrismaClient} tx
 */
async function importVideoInfoFile(filePath, tx) {
  const data = JSON.parse(fs.readFileSync(filePath, 'utf-8'))
  const normalized = normalizeInfoRow(data)
  if (!normalized) {
    return
  }
  await upsertVideo(tx, normalized.video)
  await upsertUp(tx, normalized.up)
}

/**
 * 导入单个评论 CSV 文件（新记录批量 createMany，已存在记录增量 update）。
 * @param {string} filePath
 * @param {string} bvid
 * @param {import('@prisma/client').PrismaClient} tx
 */
async function importCommentsFile(filePath, bvid, tx) {
  const rows = readCsvFile(filePath)
  const dedupedByRpid = new Map()
  for (const row of rows) {
    const rpid = toBigInt(row.rpid)
    if (rpid <= 0n) {
      continue
    }
    const ctimeText = row.ctime_text || ''
    dedupedByRpid.set(rpid, {
      rpid,
      bvid,
      mid: toBigInt(row.mid),
      user_name: row.user_name || '',
      user_level: toInt(row.user_level),
      sex: row.sex || '',
      vip: toInt(row.vip),
      message: row.message || '',
      ctime_text: ctimeText,
      ctime: parseDateTime(ctimeText),
      like_count: toBigInt(row.like || row.like_count),
      reply_count: toBigInt(row.reply_count),
      state: toInt(row.state),
      ip_location: row.ip_location || '',
      image_urls: row.image_urls || '',
    })
  }

  const validRows = Array.from(dedupedByRpid.values())
  if (validRows.length === 0) {
    return
  }

  const allRpids = validRows.map((item) => item.rpid)
  const existingRpids = new Set()
  for (const rpidChunk of chunkArray(allRpids, 1000)) {
    const found = await tx.comment.findMany({
      where: { rpid: { in: rpidChunk } },
      select: { rpid: true },
    })
    for (const row of found) {
      existingRpids.add(row.rpid)
    }
  }

  const toInsert = []
  const toUpdate = []
  for (const item of validRows) {
    if (existingRpids.has(item.rpid)) {
      toUpdate.push(item)
    } else {
      toInsert.push(item)
    }
  }

  for (const insertChunk of chunkArray(toInsert, 500)) {
    await tx.comment.createMany({
      data: insertChunk,
      skipDuplicates: true,
    })
  }

  await runInBatches(toUpdate, 40, async (item) => {
    const { rpid, ...fields } = item
    await tx.comment.update({
      where: { rpid },
      data: fields,
    })
  })
}

/**
 * 导入单个弹幕 CSV 文件（新记录批量 createMany，已存在记录增量 update）。
 * @param {string} filePath
 * @param {string} bvid
 * @param {import('@prisma/client').PrismaClient} tx
 */
async function importDanmakuFile(filePath, bvid, tx) {
  const rows = readCsvFile(filePath)
  const dedupedById = new Map()
  for (const row of rows) {
    const danmakuId = toBigInt(row['弹幕id'] || row.id)
    if (danmakuId <= 0n) {
      continue
    }
    const cidValue = toBigInt(row['分P CID'] || row.cid)
    dedupedById.set(danmakuId, {
      id: danmakuId,
      bvid,
      cid: cidValue,
      time_text: row['出现时间'] || row.time_text || '',
      weight: toInt(row['权重'] || row.weight),
      content: row['内容'] || row.content || '',
      hash: row['哈希'] || row.hash || '',
      send_time: parseDateTime(row['发送时间'] || row.send_time),
      pool: toInt(row['弹幕池'] || row.pool),
    })
  }

  const validRows = Array.from(dedupedById.values())
  if (validRows.length === 0) {
    return
  }

  const allIds = validRows.map((item) => item.id)
  const existingIds = new Set()
  for (const idChunk of chunkArray(allIds, 1000)) {
    const found = await tx.danmaku.findMany({
      where: { id: { in: idChunk } },
      select: { id: true },
    })
    for (const row of found) {
      existingIds.add(row.id)
    }
  }

  const toInsert = []
  const toUpdate = []
  for (const item of validRows) {
    if (existingIds.has(item.id)) {
      toUpdate.push(item)
    } else {
      toInsert.push(item)
    }
  }

  for (const insertChunk of chunkArray(toInsert, 500)) {
    await tx.danmaku.createMany({
      data: insertChunk,
      skipDuplicates: true,
    })
  }

  await runInBatches(toUpdate, 40, async (item) => {
    const { id, cid, ...rest } = item
    const updateData = { ...rest }
    if (cid > 0n) {
      updateData.cid = cid
    }
    await tx.danmaku.update({
      where: { id },
      data: updateData,
    })
  })
}

/**
 * 导入单个字幕 JSON 文件（新记录批量 createMany，已存在记录增量 update）。
 * @param {string} filePath
 * @param {string} bvid
 * @param {import('@prisma/client').PrismaClient} tx
 */
async function importSubtitleFile(filePath, bvid, tx) {
  const data = JSON.parse(fs.readFileSync(filePath, 'utf-8'))
  const cid = toBigInt(data.cid)
  const page = toInt(data.page)
  const language = String(data.language || '').trim().slice(0, 32)
  const languageName = String(data.language_name || '').trim().slice(0, 64)
  let body = []
  if (data.subtitle && Array.isArray(data.subtitle.body)) {
    body = data.subtitle.body
  }

  const dedupedByStart = new Map()
  for (const item of body) {
    const content = item.content || ''
    if (!content) {
      continue
    }
    const startTime = Number(item.from || 0) || 0
    const endTime = Number(item.to || 0) || 0
    const startKey = startTime.toFixed(3)
    dedupedByStart.set(startKey, {
      bvid,
      cid,
      page,
      language,
      language_name: languageName,
      start_time: startTime,
      end_time: endTime,
      content,
    })
  }

  const validItems = Array.from(dedupedByStart.values())
  if (validItems.length === 0) {
    return
  }

  const existingRows = await tx.subtitle.findMany({
    where: {
      bvid,
      cid,
      page,
      language,
    },
    select: {
      id: true,
      start_time: true,
    },
  })

  const existingIdByStartKey = new Map()
  for (const row of existingRows) {
    const key = Number(row.start_time || 0).toFixed(3)
    existingIdByStartKey.set(key, row.id)
  }

  const toInsert = []
  const toUpdate = []
  for (const item of validItems) {
    const key = item.start_time.toFixed(3)
    const existingId = existingIdByStartKey.get(key)
    if (existingId !== undefined) {
      toUpdate.push({ id: existingId, item })
    } else {
      toInsert.push(item)
    }
  }

  for (const insertChunk of chunkArray(toInsert, 500)) {
    await tx.subtitle.createMany({
      data: insertChunk,
      skipDuplicates: true,
    })
  }

  await runInBatches(toUpdate, 40, async ({ id, item }) => {
    await tx.subtitle.update({
      where: { id },
      data: {
        language_name: item.language_name,
        end_time: item.end_time,
        content: item.content,
      },
    })
  })
}

/**
 * 把单视频采集生成的文件写入 MySQL（全部通过 Prisma）。
 * @param {string} bvid
 * @param {string[]} requestedParts
 * @param {boolean} includeInfo
 * @param {Record<string, any>} crawlResult
 * @returns {Promise<string[]>}
 */
export async function persistCrawlResultWithPrisma(
  bvid,
  requestedParts,
  includeInfo,
  crawlResult,
) {
  const prisma = getPrisma()
  const partsData = (crawlResult && crawlResult.parts) || {}
  const persisted = []

  try {
    const infoData = partsData.info || {}
    const infoPath = infoData.path
    if (infoPath && (requestedParts.includes('info') || includeInfo)) {
      await importVideoInfoFile(infoPath, prisma)
      persisted.push('info')
    }

    if (requestedParts.includes('comments') && partsData.comments) {
      const paths = partsData.comments.paths || []
      if (paths.length === 0) {
        throw new Error('评论采集未生成 CSV 文件')
      }
      await importCommentsFile(paths[0], bvid, prisma)
      persisted.push('comments')
    }

    if (requestedParts.includes('danmaku') && partsData.danmaku) {
      const paths = partsData.danmaku.paths || []
      for (const filePath of paths) {
        await importDanmakuFile(filePath, bvid, prisma)
      }
      persisted.push('danmaku')
    }

    if (requestedParts.includes('subtitles') && partsData.subtitles) {
      const paths = partsData.subtitles.paths || []
      for (const filePath of paths) {
        await importSubtitleFile(filePath, bvid, prisma)
      }
      persisted.push('subtitles')
    }

    return persisted
  } catch (error) {
    throw new HttpError(500, `视频 ${bvid} 数据入库失败：${error.message}`)
  }
}

/**
 * 把 UP 主基础信息与视频列表写入 MySQL（全部通过 Prisma）。
 * @param {Record<string, any>} payload
 * @returns {Promise<{ ok: true, face_url: string }>}
 */
export async function persistUpVideosWithPrisma(payload) {
  const prisma = getPrisma()
  const mid = toBigInt(payload.mid)
  const upName = payload.up_name || ''
  let faceUrl = payload.face_url || ''
  const followerCount = toBigInt(payload.follower_count)
  const rows = Array.isArray(payload.videos) ? payload.videos : []

  try {
    if (!faceUrl && mid > 0n) {
      const existingUp = await prisma.upInfo.findUnique({
        where: { mid },
        select: { face_url: true },
      })
      if (existingUp && existingUp.face_url) {
        faceUrl = existingUp.face_url
      }
    }

    if (mid > 0n) {
      await prisma.upInfo.upsert({
        where: { mid },
        create: {
          mid,
          up_name: upName,
          face_url: faceUrl,
          follower_count: followerCount,
        },
        update: {
          up_name: upName,
          face_url: faceUrl,
          follower_count: followerCount,
        },
      })
    }

    const videoByBvid = new Map()
    const extraUpByMid = new Map()
    const allTagRows = []

    for (const row of rows) {
      const normalized = normalizeListRow(row)
      if (!normalized) {
        continue
      }
      videoByBvid.set(normalized.video.bvid, normalized.video)
      if (normalized.up.mid > 0n && normalized.up.mid !== mid) {
        extraUpByMid.set(normalized.up.mid, normalized.up)
      }
      for (const tag of normalized.tags) {
        allTagRows.push({ bvid: normalized.video.bvid, tag })
      }
    }

    const videosToPersist = Array.from(videoByBvid.values())
    if (videosToPersist.length > 0) {
      const allBvids = videosToPersist.map((item) => item.bvid)
      const existingBvids = new Set()
      for (const bvidChunk of chunkArray(allBvids, 1000)) {
        const found = await prisma.video.findMany({
          where: { bvid: { in: bvidChunk } },
          select: { bvid: true },
        })
        for (const item of found) {
          existingBvids.add(item.bvid)
        }
      }

      const toInsertVideos = []
      const toUpdateVideos = []
      for (const video of videosToPersist) {
        if (existingBvids.has(video.bvid)) {
          toUpdateVideos.push(video)
        } else {
          toInsertVideos.push(video)
        }
      }

      for (const insertChunk of chunkArray(toInsertVideos, 500)) {
        await prisma.video.createMany({
          data: insertChunk,
          skipDuplicates: true,
        })
      }

      await runInBatches(toUpdateVideos, 25, async (video) => {
        const { bvid, ...fields } = video
        await prisma.video.update({
          where: { bvid },
          data: fields,
        })
      })
    }

    if (extraUpByMid.size > 0) {
      await runInBatches(Array.from(extraUpByMid.values()), 20, async (up) => {
        await upsertUp(prisma, up)
      })
    }

    for (const tagChunk of chunkArray(allTagRows, 500)) {
      await prisma.videoTag.createMany({
        data: tagChunk,
        skipDuplicates: true,
      })
    }

    return { ok: true, face_url: faceUrl }
  } catch (error) {
    throw new HttpError(500, `UP 主视频写入数据库失败：${error.message}`)
  }
}

/**
 * 计算单条评论质量分（与原 Python database_analysis.comment_quality 公式完全一致）。
 * @param {string} message
 * @param {number} likeCount
 * @returns {number}
 */
function calculateSingleCommentQuality(message, likeCount) {
  const text = message || ''
  if (!text.trim()) {
    return 0.0
  }

  const likes = Math.max(0, Number(likeCount || 0))
  const lengthScore = Math.min(Math.log10(text.length + 1) / 1.7, 1.0)
  const likeScore = Math.min(Math.log10(likes + 1) / 1.3, 1.0)

  let infoScore = 0.6
  for (const word of INFO_WORDS) {
    if (text.includes(word)) {
      infoScore = 1.0
      break
    }
  }

  let questionScore = 0.2
  for (const word of QUESTION_WORDS) {
    if (text.includes(word)) {
      questionScore = 1.0
      break
    }
  }

  let spamPenalty = 0.0
  for (const word of SPAM_WORDS) {
    if (text.includes(word)) {
      spamPenalty = 1.0
      break
    }
  }

  const rawScore =
    0.30 * lengthScore
    + 0.20 * likeScore
    + 0.25 * infoScore
    + 0.15 * questionScore
    - 0.15 * spamPenalty

  return Math.max(0.0, Math.min(rawScore / 0.90, 1.0))
}

/**
 * 计算视频基础热度分（与 videoService.calculatePopularity 一致）。
 * @param {number} viewCount
 * @param {number} likeCount
 * @param {number} favoriteCount
 * @param {number} danmakuCount
 * @returns {number}
 */
function computePopularityScore(viewCount, likeCount, favoriteCount, danmakuCount) {
  const view = Math.max(0, Number(viewCount || 0))
  const like = Math.max(0, Number(likeCount || 0))
  const favorite = Math.max(0, Number(favoriteCount || 0))
  const danmaku = Math.max(0, Number(danmakuCount || 0))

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
    0.40 * viewScore
    + 0.25 * likeScore
    + 0.20 * favoriteScore
    + 0.15 * danmakuScore
  ) / 100.0
}

/**
 * 四舍五入到指定小数位。
 * @param {number} value
 * @param {number} digits
 * @returns {number}
 */
function roundFixed(value, digits) {
  const factor = Math.pow(10, digits)
  return Math.round(Number(value || 0) * factor) / factor
}

/**
 * 根据关键词命中与 B 站分区匹配视频学习方向（返回前 3 个分类）。
 * @param {string} text
 * @param {string} partitionName
 * @param {Array<Record<string, any>>} categories
 * @returns {Array<{ category_id: string, score: number }>}
 */
function matchVideoCategories(text, partitionName, categories) {
  const matches = []
  for (const category of categories) {
    const categoryId = category.id || ''
    if (!categoryId || categoryId === 'other') {
      continue
    }
    const keywords = Array.isArray(category.keywords) ? category.keywords : []
    const partitions = Array.isArray(category.bilibili_partitions)
      ? category.bilibili_partitions
      : []

    let keywordHits = 0
    for (const word of keywords) {
      if (text.includes(String(word || '').toLowerCase())) {
        keywordHits += 1
      }
    }

    let partitionScore = 0
    if (partitionName && partitions.includes(partitionName)) {
      partitionScore = 2
    }

    const score = keywordHits + partitionScore
    if (score > 0) {
      matches.push({ category_id: categoryId, score })
    }
  }

  matches.sort((left, right) => right.score - left.score)
  if (matches.length === 0) {
    return [{ category_id: 'other', score: 0 }]
  }
  return matches.slice(0, 3)
}

/**
 * 使用 Prisma 读取视频数据、调用 Python 纯 NLP 计算，并将评分/文本/分类写回 MySQL。
 * @param {string} bvid
 */
export async function analyzeVideoWithPrisma(bvid) {
  const prisma = getPrisma()
  const cancelKey = videoCancelKey(bvid)

  const [video, tagRows, danmakuRows, commentRows, subtitleRows] = await Promise.all([
    prisma.video.findUnique({ where: { bvid } }),
    prisma.videoTag.findMany({ where: { bvid }, select: { tag: true } }),
    prisma.danmaku.findMany({ where: { bvid }, select: { content: true } }),
    prisma.comment.findMany({
      where: { bvid },
      select: { message: true, like_count: true },
    }),
    prisma.subtitle.findMany({
      where: { bvid },
      select: { language: true, content: true },
    }),
  ])

  if (!video) {
    throw new HttpError(500, `视频 ${bvid} 尚未入库，无法分析`)
  }

  raiseIfCancelled(cancelKey)

  const danmakuContents = []
  for (const row of danmakuRows) {
    danmakuContents.push(row.content || '')
  }

  const subtitleItems = []
  for (const row of subtitleRows) {
    subtitleItems.push({
      language: row.language || '',
      content: row.content || '',
    })
  }

  // 仅将弹幕情感与字幕关键词提取交给 Python（SnowNLP + jieba），不涉及数据库。
  const nlpResult = await analyzeVideoContentInPython(
    bvid,
    danmakuContents,
    subtitleItems,
  )

  raiseIfCancelled(cancelKey)

  // 计算评论平均质量分
  const commentScores = []
  for (const row of commentRows) {
    const message = row.message || ''
    if (!message.trim()) {
      continue
    }
    commentScores.push(
      calculateSingleCommentQuality(message, Number(row.like_count || 0)),
    )
  }

  let commentQuality = null
  if (commentScores.length > 0) {
    let sum = 0
    for (const item of commentScores) {
      sum += item
    }
    commentQuality = roundFixed(sum / commentScores.length, 5)
  }

  const popularity = roundFixed(
    computePopularityScore(
      Number(video.view_count || 0),
      Number(video.like_count || 0),
      Number(video.favorite_count || 0),
      Number(video.danmaku_count || 0),
    ),
    5,
  )

  const tags = []
  for (const row of tagRows) {
    tags.push(row.tag)
  }

  let keywords = null
  if (typeof nlpResult.keywords === 'string' && nlpResult.keywords.length > 0) {
    keywords = nlpResult.keywords
  }

  let sentiment = null
  if (typeof nlpResult.sentiment === 'number') {
    sentiment = nlpResult.sentiment
  }

  let categoryHint = null
  if (typeof nlpResult.category_hint === 'string' && nlpResult.category_hint) {
    categoryHint = nlpResult.category_hint
  }

  const danmakuCount = Number(nlpResult.danmaku_count || 0)
  const subtitleCount = Number(nlpResult.subtitle_count || 0)
  const commentCount = commentScores.length

  const textParts = []
  if (video.title) {
    textParts.push(video.title)
  }
  if (video.description) {
    textParts.push(video.description)
  }
  if (tags.length > 0) {
    textParts.push(tags.join(' '))
  }
  if (keywords) {
    textParts.push(keywords)
  }
  const videoText = textParts.join(' ').trim()

  const categoryParts = []
  if (video.title) {
    categoryParts.push(video.title)
  }
  if (video.description) {
    categoryParts.push(video.description)
  }
  if (video.partition_name) {
    categoryParts.push(video.partition_name)
  }
  if (tags.length > 0) {
    categoryParts.push(tags.join(' '))
  }
  if (keywords) {
    categoryParts.push(keywords)
  }
  const categorySearchText = categoryParts.join(' ').toLowerCase()
  const { categories } = loadCategoriesConfig()
  const matchedCategories = matchVideoCategories(
    categorySearchText,
    video.partition_name || '',
    categories,
  )

  const categoryRecords = []
  for (const item of matchedCategories) {
    categoryRecords.push({
      bvid,
      category_id: item.category_id,
      score: item.score,
    })
  }

  await prisma.$transaction([
    prisma.videoScore.upsert({
      where: { bvid },
      create: {
        bvid,
        popularity,
        sentiment,
        comment_quality: commentQuality,
        danmaku_count: danmakuCount,
        comment_count: commentCount,
        subtitle_count: subtitleCount,
        keywords,
        category_hint: categoryHint,
      },
      update: {
        popularity,
        sentiment,
        comment_quality: commentQuality,
        danmaku_count: danmakuCount,
        comment_count: commentCount,
        subtitle_count: subtitleCount,
        keywords,
        category_hint: categoryHint,
      },
    }),
    prisma.videoText.upsert({
      where: { bvid },
      create: {
        bvid,
        video_text: videoText,
      },
      update: {
        video_text: videoText,
      },
    }),
    prisma.videoCategory.deleteMany({
      where: { bvid },
    }),
    prisma.videoCategory.createMany({
      data: categoryRecords,
      skipDuplicates: true,
    }),
  ])
}

/**
 * 组合采集入库与分析写库（全部通过 Prisma 完成落库）。
 * @param {string} bvid
 * @param {string[]} requestedParts
 * @param {boolean} includeInfo
 * @param {Record<string, any>} crawlResult
 * @returns {Promise<string[]>}
 */
export async function persistAndAnalyzeWithPrisma(
  bvid,
  requestedParts,
  includeInfo,
  crawlResult,
) {
  const persisted = await persistCrawlResultWithPrisma(
    bvid,
    requestedParts,
    includeInfo,
    crawlResult,
  )
  await analyzeVideoWithPrisma(bvid)
  return persisted
}

/**
 * 计算单视频与查询词的相关度，并在生成新向量时通过 Prisma 缓存到 video_embeddings。
 * @param {string} bvid
 * @param {string} query
 * @returns {Promise<number>}
 */
export async function computeRelevanceWithPrisma(bvid, query) {
  if (!bvid || !query) {
    return 0.0
  }

  const prisma = getPrisma()
  const [video, textRow, embeddingRow] = await Promise.all([
    prisma.video.findUnique({
      where: { bvid },
      select: { bvid: true, title: true },
    }),
    prisma.videoText.findUnique({
      where: { bvid },
      select: { video_text: true },
    }),
    prisma.videoEmbedding.findUnique({
      where: { bvid },
      select: { embedding: true, dimension: true },
    }),
  ])

  if (!video) {
    return 0.0
  }

  let videoText = ''
  if (textRow && textRow.video_text) {
    videoText = textRow.video_text
  } else if (video.title) {
    videoText = video.title
  }

  let existingEmbeddingBase64 = null
  let existingDimension = 0
  if (embeddingRow && embeddingRow.embedding) {
    existingEmbeddingBase64 = Buffer.from(embeddingRow.embedding).toString('base64')
    existingDimension = Number(embeddingRow.dimension || 0)
  }

  const response = await computeRelevanceInPython({
    bvid,
    query,
    video_text: videoText,
    existing_embedding_base64: existingEmbeddingBase64,
    existing_dimension: existingDimension,
  })

  if (
    typeof response.new_embedding_base64 === 'string'
    && response.new_embedding_base64.length > 0
  ) {
    const vectorBuffer = Buffer.from(response.new_embedding_base64, 'base64')
    const dimension = Number(response.new_dimension || 0)
    await prisma.videoEmbedding.upsert({
      where: { bvid },
      create: {
        bvid,
        embedding: vectorBuffer,
        dimension,
      },
      update: {
        embedding: vectorBuffer,
        dimension,
      },
    })
  }

  return Number(response.relevance_score || 0.0)
}
