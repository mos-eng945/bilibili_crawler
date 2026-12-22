/**
 * 当前用户 Bilibili Cookie 读取与解密服务。
 * 采集任务只能使用当前登录用户自己在数据库中保存并启用的 Cookie，绝不读取本机全局登录态文件。
 */

import { getPrisma } from '../db.js'
import { HttpError } from '../errors.js'
import { decryptCookieValue } from '../security.js'

/**
 * 获取当前登录用户最新一条启用中的 Bilibili Cookie 明文（仅在服务端内存中传给子进程）。
 * @param {number | null | undefined} userId
 * @returns {Promise<string>}
 */
export async function requireActiveUserCookie(userId) {
  if (userId === null || userId === undefined) {
    throw new HttpError(401, '请先登录后再使用 Bilibili 采集功能')
  }

  const prisma = getPrisma()
  const record = await prisma.bilibiliCookie.findFirst({
    where: {
      user_id: BigInt(userId),
      is_active: true,
    },
    orderBy: [{ updated_at: 'desc' }, { id: 'desc' }],
    select: {
      cookie_value: true,
    },
  })

  if (!record || !record.cookie_value) {
    throw new HttpError(
      400,
      '请先在 Cookie 管理中通过浏览器扫码登录获取并启用自己的 Bilibili Cookie',
      'bilibili_cookie_missing',
    )
  }

  let plainCookie = ''
  try {
    plainCookie = decryptCookieValue(record.cookie_value).trim()
  } catch {
    throw new HttpError(500, '当前用户的 Cookie 解密失败，请重新扫码获取')
  }

  if (!plainCookie) {
    throw new HttpError(
      400,
      '请先在 Cookie 管理中通过浏览器扫码登录获取并启用自己的 Bilibili Cookie',
      'bilibili_cookie_missing',
    )
  }

  return plainCookie
}
