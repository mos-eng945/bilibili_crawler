/**
 * Bilibili 官方 Web 端二维码扫码登录服务。
 * 负责生成登录二维码、轮询扫码状态、提取登录 Cookie 并校验账号信息。
 */

import QRCode from 'qrcode'
import { HttpError } from '../errors.js'

const QR_GENERATE_URL = 'https://passport.bilibili.com/x/passport-login/web/qrcode/generate'
const QR_POLL_URL = 'https://passport.bilibili.com/x/passport-login/web/qrcode/poll'
const NAV_URL = 'https://api.bilibili.com/x/web-interface/nav'
const SPI_URL = 'https://api.bilibili.com/x/frontend/finger/spi'

const REQUEST_TIMEOUT_MS = 10000
const SESSION_TTL_MS = 10 * 60 * 1000

const BILI_HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  Referer: 'https://www.bilibili.com/',
  Origin: 'https://www.bilibili.com',
}

const FALLBACK_COOKIE_KEYS = [
  'SESSDATA',
  'bili_jct',
  'DedeUserID',
  'DedeUserID__ckMd5',
  'sid',
]

/**
 * 记录二维码会话归属，防止跨用户轮询或消费他人的 qrcode_key。
 * @type {Map<string, { userId: number, createdAt: number }>}
 */
const qrSessions = new Map()

/**
 * 清理过期的内存二维码会话记录。
 */
function pruneExpiredSessions() {
  const now = Date.now()
  for (const [key, session] of qrSessions.entries()) {
    if (now - session.createdAt > SESSION_TTL_MS) {
      qrSessions.delete(key)
    }
  }
}

/**
 * 从响应的 Set-Cookie 头数组解析出键值对映射。
 * @param {string[]} setCookies
 * @returns {Map<string, string>}
 */
export function parseSetCookieHeaders(setCookies) {
  const cookieMap = new Map()
  if (!Array.isArray(setCookies)) {
    return cookieMap
  }

  for (const rawHeader of setCookies) {
    if (typeof rawHeader !== 'string') {
      continue
    }

    const firstSegment = rawHeader.split(';')[0]
    if (!firstSegment) {
      continue
    }

    const eqIndex = firstSegment.indexOf('=')
    if (eqIndex <= 0) {
      continue
    }

    const name = firstSegment.slice(0, eqIndex).trim()
    const value = firstSegment.slice(eqIndex + 1).trim()
    if (!name || !value || value.toLowerCase() === 'deleted') {
      continue
    }

    cookieMap.set(name, value)
  }

  return cookieMap
}

/**
 * 从扫码成功返回的 crossDomain URL 参数中补充缺失的关键 Cookie。
 * @param {Map<string, string>} cookieMap
 * @param {string} crossDomainUrl
 */
export function mergeCookiesFromCrossDomainUrl(cookieMap, crossDomainUrl) {
  if (typeof crossDomainUrl !== 'string' || !crossDomainUrl.trim()) {
    return
  }

  let parsedUrl
  try {
    parsedUrl = new URL(crossDomainUrl)
  } catch {
    return
  }

  for (const key of FALLBACK_COOKIE_KEYS) {
    if (cookieMap.has(key)) {
      continue
    }
    const value = parsedUrl.searchParams.get(key)
    if (value && value.trim()) {
      cookieMap.set(key, value.trim())
    }
  }
}

/**
 * 尝试向 B 站 spi 接口获取 buvid3 / buvid4，降低后续采集风控概率。
 * 失败时静默忽略，不影响主登录流程。
 * @param {Map<string, string>} cookieMap
 */
async function enrichBuvidCookies(cookieMap) {
  if (cookieMap.has('buvid3') && cookieMap.has('buvid4')) {
    return
  }

  try {
    const response = await fetch(SPI_URL, {
      method: 'GET',
      headers: BILI_HEADERS,
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    })
    if (!response.ok) {
      return
    }
    const json = await response.json()
    if (!json || json.code !== 0 || !json.data) {
      return
    }
    if (!cookieMap.has('buvid3') && typeof json.data.b_3 === 'string' && json.data.b_3.trim()) {
      cookieMap.set('buvid3', json.data.b_3.trim())
    }
    if (!cookieMap.has('buvid4') && typeof json.data.b_4 === 'string' && json.data.b_4.trim()) {
      cookieMap.set('buvid4', json.data.b_4.trim())
    }
  } catch {
    // buvid 补全失败不阻断登录
  }
}

/**
 * 将 Cookie 键值对映射格式化为标准 HTTP Cookie 请求头字符串。
 * @param {Map<string, string>} cookieMap
 * @returns {string}
 */
export function formatCookieHeader(cookieMap) {
  const parts = []
  for (const [name, value] of cookieMap.entries()) {
    parts.push(`${name}=${value}`)
  }
  return parts.join('; ')
}

/**
 * 请求 B 站 nav 接口校验登录态并返回账号昵称与 UID。
 * @param {string} cookieHeader
 * @returns {Promise<{ uname: string, mid: number }>}
 */
async function fetchBilibiliAccountInfo(cookieHeader) {
  let response
  try {
    response = await fetch(NAV_URL, {
      method: 'GET',
      headers: {
        ...BILI_HEADERS,
        Cookie: cookieHeader,
      },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    })
  } catch (error) {
    throw new HttpError(502, `校验 B 站登录态失败：${error.message}`)
  }

  if (!response.ok) {
    throw new HttpError(502, `校验 B 站登录态失败（HTTP ${response.status}）`)
  }

  let json
  try {
    json = await response.json()
  } catch {
    throw new HttpError(502, '校验 B 站登录态返回了无效数据')
  }

  let navData = null
  if (json && json.data) {
    navData = json.data
  }
  if (!navData || navData.isLogin !== true) {
    throw new HttpError(502, '扫码登录返回的 Cookie 未通过 B 站登录态校验')
  }

  return {
    uname: String(navData.uname || '').trim(),
    mid: Number(navData.mid || 0),
  }
}

/**
 * 向 B 站申请扫码登录二维码并生成 Data URL 图片。
 * @param {number} userId
 * @returns {Promise<{ qrcode_key: string, qr_image: string }>}
 */
export async function generateBilibiliQrLoginSession(userId) {
  pruneExpiredSessions()

  let response
  try {
    response = await fetch(QR_GENERATE_URL, {
      method: 'GET',
      headers: BILI_HEADERS,
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    })
  } catch (error) {
    throw new HttpError(502, `请求 B 站二维码接口失败：${error.message}`)
  }

  if (!response.ok) {
    throw new HttpError(502, `请求 B 站二维码接口失败（HTTP ${response.status}）`)
  }

  let json
  try {
    json = await response.json()
  } catch {
    throw new HttpError(502, 'B 站二维码接口返回了无效 JSON')
  }

  if (!json || json.code !== 0 || !json.data) {
    let message = '获取 B 站登录二维码失败'
    if (json && typeof json.message === 'string' && json.message) {
      message = `获取 B 站登录二维码失败：${json.message}`
    }
    throw new HttpError(502, message)
  }

  const qrUrl = String(json.data.url || '').trim()
  const qrcodeKey = String(json.data.qrcode_key || '').trim()
  if (!qrUrl || !qrcodeKey) {
    throw new HttpError(502, 'B 站未返回有效的二维码信息')
  }

  let qrImage
  try {
    qrImage = await QRCode.toDataURL(qrUrl, {
      width: 240,
      margin: 2,
      errorCorrectionLevel: 'M',
    })
  } catch (error) {
    throw new HttpError(500, `生成二维码图片失败：${error.message}`)
  }

  qrSessions.set(qrcodeKey, {
    userId,
    createdAt: Date.now(),
  })

  return {
    qrcode_key: qrcodeKey,
    qr_image: qrImage,
  }
}

/**
 * 轮询 B 站二维码扫码状态；扫码确认后提取 Cookie 并校验账号信息。
 * @param {number} userId
 * @param {string} qrcodeKey
 * @returns {Promise<
 *   | { status: 'waiting' | 'scanned' | 'expired', message: string }
 *   | { status: 'confirmed', cookie_value: string, uname: string, mid: number }
 * >}
 */
export async function pollBilibiliQrLoginSession(userId, qrcodeKey) {
  pruneExpiredSessions()

  const session = qrSessions.get(qrcodeKey)
  if (!session) {
    return {
      status: 'expired',
      message: '二维码已过期，请点击「刷新二维码」重新获取',
    }
  }

  if (session.userId !== userId) {
    throw new HttpError(403, '无权查询该登录二维码状态')
  }

  const pollUrl = `${QR_POLL_URL}?qrcode_key=${encodeURIComponent(qrcodeKey)}`

  let response
  try {
    response = await fetch(pollUrl, {
      method: 'GET',
      headers: BILI_HEADERS,
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    })
  } catch (error) {
    throw new HttpError(502, `轮询 B 站扫码状态失败：${error.message}`)
  }

  if (!response.ok) {
    throw new HttpError(502, `轮询 B 站扫码状态失败（HTTP ${response.status}）`)
  }

  let json
  try {
    json = await response.json()
  } catch {
    throw new HttpError(502, 'B 站扫码状态接口返回了无效 JSON')
  }

  if (!json || json.code !== 0 || !json.data) {
    let message = '轮询 B 站扫码状态失败'
    if (json && typeof json.message === 'string' && json.message) {
      message = `轮询 B 站扫码状态失败：${json.message}`
    }
    throw new HttpError(502, message)
  }

  const statusCode = Number(json.data.code)

  if (statusCode === 86101) {
    return {
      status: 'waiting',
      message: '请使用手机 B 站 App 扫描二维码',
    }
  }

  if (statusCode === 86090) {
    return {
      status: 'scanned',
      message: '已扫码，请在手机端点击确认登录',
    }
  }

  if (statusCode === 86038) {
    qrSessions.delete(qrcodeKey)
    return {
      status: 'expired',
      message: '二维码已过期，请点击「刷新二维码」重新获取',
    }
  }

  if (statusCode !== 0) {
    let detail = `未知扫码状态（code=${statusCode}）`
    if (typeof json.data.message === 'string' && json.data.message) {
      detail = json.data.message
    }
    throw new HttpError(502, `扫码登录失败：${detail}`)
  }

  // 登录已确认，立即消费会话防止重复入库。
  qrSessions.delete(qrcodeKey)

  let setCookies = []
  if (typeof response.headers.getSetCookie === 'function') {
    setCookies = response.headers.getSetCookie()
  }

  const cookieMap = parseSetCookieHeaders(setCookies)
  mergeCookiesFromCrossDomainUrl(cookieMap, json.data.url)
  await enrichBuvidCookies(cookieMap)

  if (!cookieMap.has('SESSDATA')) {
    throw new HttpError(502, '扫码登录成功但未获取到有效的 SESSDATA Cookie')
  }

  const cookieHeader = formatCookieHeader(cookieMap)
  const accountInfo = await fetchBilibiliAccountInfo(cookieHeader)

  return {
    status: 'confirmed',
    cookie_value: cookieHeader,
    uname: accountInfo.uname,
    mid: accountInfo.mid,
  }
}
