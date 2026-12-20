/**
 * UP 主公开视频采集与入库路由。
 */

import { HttpError } from '../errors.js'
import { fetchUpVideos } from '../services/pythonBridge.js'
import { persistUpVideosWithPrisma } from '../services/videoPersistService.js'
import { calculatePopularity, roundNumber } from '../services/videoService.js'

/**
 * @param {import('fastify').FastifyInstance} app
 */
export async function registerUpRoutes(app) {
  app.get('/api/up/:mid/videos', async (request) => {
    const rawMid = String(request.params.mid || '').trim()
    if (!/^\d+$/.test(rawMid)) {
      throw new HttpError(422, 'UP 主 MID 必须是正整数')
    }

    const mid = Number.parseInt(rawMid, 10)
    if (!Number.isSafeInteger(mid) || mid <= 0) {
      throw new HttpError(422, 'UP 主 MID 必须大于 0')
    }

    const upResult = await fetchUpVideos(mid)

    let rows = []
    if (Array.isArray(upResult.videos)) {
      rows = upResult.videos
    }

    let upName = upResult.up_name || ''
    if (!upName && rows.length > 0 && rows[0].author) {
      upName = rows[0].author
    }

    let faceUrl = upResult.face_url || ''
    const followerCount = Number.parseInt(String(upResult.follower_count || 0), 10) || 0

    const persisted = await persistUpVideosWithPrisma({
      mid,
      up_name: upName,
      face_url: faceUrl,
      follower_count: followerCount,
      videos: rows,
    })

    if (!faceUrl && persisted.face_url) {
      faceUrl = persisted.face_url
    }

    const videos = []
    for (const row of rows) {
      const viewCount = Number.parseInt(String(row.play_count || 0), 10) || 0
      const likeCount = Number.parseInt(String(row.like || 0), 10) || 0
      const favoriteCount = Number.parseInt(String(row.favorite_count || 0), 10) || 0
      const danmakuCount = Number.parseInt(String(row.danmaku_count || 0), 10) || 0
      const popularity = calculatePopularity(
        viewCount,
        likeCount,
        favoriteCount,
        danmakuCount,
      )

      videos.push({
        bvid: row.bvid || '',
        title: row.title || '',
        cover_url: row.cover_url || '',
        view_count: viewCount,
        score: roundNumber(popularity, 4),
      })
    }

    videos.sort((left, right) => right.view_count - left.view_count)

    let total = videos.length
    const parsedTotal = Number.parseInt(String(upResult.total || 0), 10)
    if (!Number.isNaN(parsedTotal) && parsedTotal > 0) {
      total = parsedTotal
    }

    return {
      mid,
      up_name: upName,
      face_url: faceUrl,
      follower_count: followerCount,
      total,
      videos,
    }
  })
}
