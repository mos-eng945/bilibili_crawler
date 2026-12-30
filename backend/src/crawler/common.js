/**
 * Bilibili 采集通用工具：时间格式化、文本清理、分区映射、重试与并发控制。
 */

import { HttpError } from '../errors.js'

export const DEFAULT_RETRY_ATTEMPTS = 5
export const DEFAULT_RETRY_DELAY_MS = 1000

const NON_RETRYABLE_ERROR_MARKERS = [
  'code=-404 ',
  'code=-403 ',
  'code=62002 ',
  'code=62004 ',
  'code=12002 ',
  'HTTP 404',
]

const RATE_LIMIT_ERROR_MARKERS = [
  'HTTP 412',
  'HTTP 429',
  'code=-412 ',
  'code=-509 ',
  'code=-799 ',
  'v_voucher',
]

/**
 * B 站官方分区编号到分区名称的映射表。
 * @type {Record<number, string>}
 */
export const ZONE_NAMES = {
  1: '动画',
  3: '音乐',
  4: '游戏',
  5: '娱乐',
  11: '电视剧',
  13: '番剧',
  17: '单机游戏',
  19: 'Mugen',
  20: '宅舞',
  21: '日常',
  22: '鬼畜调教',
  23: '电影',
  24: 'MAD·AMV',
  25: 'MMD·3D',
  26: '音MAD',
  27: '综合',
  28: '原创音乐',
  29: '音乐现场',
  30: 'VOCALOID·UTAU',
  31: '翻唱',
  32: '完结动画',
  33: '连载动画',
  36: '知识',
  37: '人文·历史',
  47: '同人·手书',
  51: '资讯',
  59: '演奏',
  65: '网络游戏',
  71: '综艺',
  75: '动物综合',
  76: '美食制作',
  83: '其他国家',
  85: '小剧场',
  86: '特摄',
  95: '数码',
  119: '鬼畜',
  121: 'GMV',
  122: '野生技能协会',
  124: '社科·法律·心理',
  126: '人力VOCALOID',
  127: '教程演示',
  129: '舞蹈',
  130: '音乐综合',
  136: '音游',
  137: '明星综合',
  138: '搞笑',
  145: '欧美电影',
  146: '日本电影',
  147: '华语电影',
  152: '官方延伸',
  153: '国产动画',
  154: '舞蹈综合',
  155: '时尚',
  156: '舞蹈教程',
  157: '美妆护肤',
  158: '穿搭',
  159: '时尚潮流',
  160: '生活',
  161: '手工',
  162: '绘画',
  164: '健身',
  167: '国创',
  168: '国产原创相关',
  169: '布袋戏',
  170: '资讯',
  171: '电子竞技',
  172: '手机游戏',
  173: '桌游棋牌',
  176: '汽车生活',
  177: '纪录片',
  178: '科学·探索·自然',
  179: '军事',
  180: '社会·美食·旅行',
  181: '影视',
  182: '影视杂谈',
  183: '影视剪辑',
  184: '预告·资讯',
  185: '国产剧',
  187: '海外剧',
  188: '科技',
  193: 'MV',
  195: '动态漫·广播剧',
  198: '街舞',
  199: '明星舞蹈',
  200: '国风舞蹈',
  201: '科学科普',
  202: '资讯',
  203: '热点',
  204: '环球',
  205: '社会',
  206: '综合',
  207: '财经商业',
  208: '校园学习',
  209: '职业职场',
  210: '模玩·周边',
  211: '美食',
  212: '美食侦探',
  213: '美食测评',
  214: '田园美食',
  215: '美食记录',
  216: '鬼畜剧场',
  217: '动物圈',
  218: '喵星人',
  219: '汪星人',
  220: '动物二创',
  221: '野生动物',
  222: '小宠异宠',
  223: '汽车',
  227: '购车攻略',
  228: '人文历史',
  229: '设计·创意',
  230: '软件应用',
  231: '计算机技术',
  232: '科工机械',
  233: '极客DIY',
  234: '运动',
  235: '篮球',
  236: '竞技体育',
  237: '运动文化',
  238: '运动综合',
  239: '家居房产',
  240: '摩托车',
  241: '娱乐杂谈',
  242: '娱乐粉丝创作',
  243: '乐评盘点',
  244: '音乐教学',
  245: '赛车',
  246: '改装玩车',
  247: '新能源车',
  248: '房车',
  249: '足球',
  250: '出行',
  251: '三农',
  252: '仿妆cos',
  253: '动漫杂谈',
  254: '亲子',
  255: '颜值·网红舞',
  256: '短片',
  257: '配音',
  258: '汽车知识科普',
  259: 'AI影像',
  260: '影视整活',
  261: '影视综合',
  262: 'CP安利',
  263: '颜值安利',
  264: '娱乐资讯',
  265: 'AI音乐',
  266: '音乐粉丝饭拍',
  267: '电台',
  65539: '游戏中心',
  65541: '专栏',
  65545: '放映厅',
  65549: '工房集市',
  65550: '游戏赛事',
  65551: '小黑屋',
  65552: '全区排行榜',
  65553: '活动中心',
  65555: '漫画',
  65556: '原创排行榜',
  65557: '公开课',
  65559: 'VLOG',
  65560: '课堂',
  65563: '新歌热榜',
}

/**
 * 按分区编号返回分区名，未收录返回空串。
 * @param {unknown} tid
 * @returns {string}
 */
export function zoneName(tid) {
  const numericTid = Number(tid)
  if (!Number.isInteger(numericTid)) {
    return ''
  }
  const name = ZONE_NAMES[numericTid]
  if (typeof name === 'string') {
    return name
  }
  return ''
}

const NAMED_HTML_ENTITIES = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
}

/**
 * 反转义常见 HTML 实体字符。
 * @param {string} text
 * @returns {string}
 */
function unescapeHtmlEntities(text) {
  return text.replace(/&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z]+);/g, (match, entity) => {
    if (entity.startsWith('#x') || entity.startsWith('#X')) {
      const codePoint = Number.parseInt(entity.slice(2), 16)
      if (!Number.isNaN(codePoint) && codePoint > 0 && codePoint <= 0x10ffff) {
        return String.fromCodePoint(codePoint)
      }
      return match
    }
    if (entity.startsWith('#')) {
      const codePoint = Number.parseInt(entity.slice(1), 10)
      if (!Number.isNaN(codePoint) && codePoint > 0 && codePoint <= 0x10ffff) {
        return String.fromCodePoint(codePoint)
      }
      return match
    }
    const replacement = NAMED_HTML_ENTITIES[entity.toLowerCase()]
    if (replacement !== undefined) {
      return replacement
    }
    return match
  })
}

/**
 * 移除 HTML 标签并反转义实体字符。
 * @param {unknown} value
 * @returns {string}
 */
export function cleanHtmlText(value) {
  if (value === null || value === undefined) {
    return ''
  }
  const withoutTags = String(value).replace(/<[^>]+>/g, '')
  return unescapeHtmlEntities(withoutTags).trim()
}

/**
 * 把 B 站常见的协议相对 URL 或 HTTP URL 转成 HTTPS。
 * @param {unknown} value
 * @returns {string}
 */
export function normalizeUrl(value) {
  if (value === null || value === undefined) {
    return ''
  }
  const url = String(value).trim()
  if (url.startsWith('//')) {
    return `https:${url}`
  }
  if (url.startsWith('http://')) {
    return `https://${url.slice('http://'.length)}`
  }
  return url
}

/**
 * 把秒数、分:秒或时:分:秒转换成整数秒。
 * @param {unknown} value
 * @returns {number}
 */
export function parseDurationSeconds(value) {
  if (typeof value === 'number') {
    if (!Number.isFinite(value) || value < 0) {
      return 0
    }
    return Math.trunc(value)
  }

  if (value === null || value === undefined) {
    return 0
  }

  const text = String(value).trim()
  if (!text) {
    return 0
  }

  const rawParts = text.split(':')
  if (rawParts.length < 1 || rawParts.length > 3) {
    return 0
  }

  const parts = []
  for (const rawPart of rawParts) {
    if (!/^\d+$/.test(rawPart.trim())) {
      return 0
    }
    const parsed = Number.parseInt(rawPart.trim(), 10)
    if (Number.isNaN(parsed) || parsed < 0) {
      return 0
    }
    parts.push(parsed)
  }

  if (parts.length === 1) {
    return parts[0]
  }
  if (parts.length === 2) {
    return parts[0] * 60 + parts[1]
  }
  return parts[0] * 3600 + parts[1] * 60 + parts[2]
}

/**
 * 把整数补齐到两位字符串。
 * @param {number} num
 * @returns {string}
 */
function pad2(num) {
  return String(num).padStart(2, '0')
}

/**
 * 把秒级时间戳转换成中国时区（UTC+8）的年月日时分秒组件。
 * @param {unknown} timestamp
 * @returns {{ year: number, month: number, day: number, hours: number, minutes: number, seconds: number } | null}
 */
function timestampToChinaParts(timestamp) {
  if (timestamp === null || timestamp === undefined || timestamp === '') {
    return null
  }
  const numeric = Number(timestamp)
  if (!Number.isFinite(numeric)) {
    return null
  }
  const ms = Math.trunc(numeric) * 1000 + 8 * 3600 * 1000
  const date = new Date(ms)
  if (Number.isNaN(date.getTime())) {
    return null
  }
  return {
    year: date.getUTCFullYear(),
    month: date.getUTCMonth() + 1,
    day: date.getUTCDate(),
    hours: date.getUTCHours(),
    minutes: date.getUTCMinutes(),
    seconds: date.getUTCSeconds(),
  }
}

/**
 * 把秒级时间戳转换成中国时区 ISO 时间字符串（例如 2026-01-01T08:00:00+08:00）。
 * @param {unknown} timestamp
 * @returns {string}
 */
export function formatPublishedAt(timestamp) {
  const parts = timestampToChinaParts(timestamp)
  if (!parts) {
    return ''
  }
  return `${parts.year}-${pad2(parts.month)}-${pad2(parts.day)}T${pad2(parts.hours)}:${pad2(parts.minutes)}:${pad2(parts.seconds)}+08:00`
}

/**
 * 把秒级时间戳转换成中国时区可读时间（YYYY-MM-DD HH:mm:ss）。
 * @param {unknown} timestamp
 * @returns {string}
 */
export function formatChinaTime(timestamp) {
  const parts = timestampToChinaParts(timestamp)
  if (!parts) {
    return ''
  }
  return `${parts.year}-${pad2(parts.month)}-${pad2(parts.day)} ${pad2(parts.hours)}:${pad2(parts.minutes)}:${pad2(parts.seconds)}`
}

/**
 * 把毫秒偏移转换成 HH:MM:SS。
 * @param {unknown} milliseconds
 * @returns {string}
 */
export function formatMilliseconds(milliseconds) {
  const numeric = Number(milliseconds)
  if (!Number.isFinite(numeric)) {
    return ''
  }
  const totalSeconds = Math.floor(Math.max(0, Math.trunc(numeric)) / 1000)
  const hours = Math.floor(totalSeconds / 3600)
  const remainder = totalSeconds % 3600
  const minutes = Math.floor(remainder / 60)
  const seconds = remainder % 60
  return `${pad2(hours)}:${pad2(minutes)}:${pad2(seconds)}`
}

/**
 * 判断错误是否为任务取消错误。
 * @param {unknown} error
 * @returns {boolean}
 */
export function isAbortError(error) {
  if (!error) {
    return false
  }
  if (error instanceof HttpError && error.code === 'cancelled') {
    return true
  }
  if (error.name === 'AbortError') {
    return true
  }
  return false
}

/**
 * 如果 AbortSignal 已被触发，立即抛出 409 取消错误。
 * @param {AbortSignal | null | undefined} signal
 */
export function throwIfAborted(signal) {
  if (signal && signal.aborted) {
    throw new HttpError(409, '分析已停止', 'cancelled')
  }
}

/**
 * 判断错误是否属于资源不存在或无权限等无需重试的确定性错误。
 * @param {unknown} error
 * @returns {boolean}
 */
export function isNonRetryableError(error) {
  let message = ''
  if (error && typeof error.message === 'string') {
    message = error.message
  } else {
    message = String(error || '')
  }

  for (const marker of NON_RETRYABLE_ERROR_MARKERS) {
    if (message.includes(marker)) {
      return true
    }
  }
  return false
}

/**
 * 判断错误是否属于平台限流或风控。
 * @param {unknown} error
 * @returns {boolean}
 */
export function isRateLimitError(error) {
  let message = ''
  if (error && typeof error.message === 'string') {
    message = error.message
  } else {
    message = String(error || '')
  }

  for (const marker of RATE_LIMIT_ERROR_MARKERS) {
    if (message.includes(marker)) {
      return true
    }
  }
  return false
}

/**
 * 支持 AbortSignal 的异步等待。
 * @param {number} ms
 * @param {AbortSignal | null | undefined} [signal]
 * @returns {Promise<void>}
 */
export function sleep(ms, signal = null) {
  if (ms <= 0) {
    throwIfAborted(signal)
    return Promise.resolve()
  }

  return new Promise((resolve, reject) => {
    if (signal && signal.aborted) {
      reject(new HttpError(409, '分析已停止', 'cancelled'))
      return
    }

    const onAbort = () => {
      clearTimeout(timer)
      reject(new HttpError(409, '分析已停止', 'cancelled'))
    }

    const timer = setTimeout(() => {
      if (signal) {
        signal.removeEventListener('abort', onAbort)
      }
      resolve()
    }, ms)

    if (signal) {
      signal.addEventListener('abort', onAbort, { once: true })
    }
  })
}

/**
 * 带重试与退避的异步请求包装器。
 * @template T
 * @param {() => Promise<T>} fn
 * @param {{ attempts?: number, retryDelayMs?: number, signal?: AbortSignal | null }} [options]
 * @returns {Promise<T>}
 */
export async function requestWithRetry(fn, options = {}) {
  let attempts = DEFAULT_RETRY_ATTEMPTS
  if (typeof options.attempts === 'number' && options.attempts >= 1) {
    attempts = Math.trunc(options.attempts)
  }

  let retryDelayMs = DEFAULT_RETRY_DELAY_MS
  if (typeof options.retryDelayMs === 'number' && options.retryDelayMs > 0) {
    retryDelayMs = options.retryDelayMs
  }

  const signal = options.signal || null

  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    throwIfAborted(signal)
    try {
      return await fn()
    } catch (error) {
      if (isAbortError(error)) {
        throw new HttpError(409, '分析已停止', 'cancelled')
      }
      if (isNonRetryableError(error) || attempt === attempts) {
        throw error
      }

      let delayMs = 250 * attempt
      if (isRateLimitError(error)) {
        delayMs = retryDelayMs * attempt
      }
      await sleep(delayMs, signal)
    }
  }

  throw new Error('请求重试失败')
}

/**
 * 按指定并发度执行异步任务并按输入顺序返回结果。
 * @template T, R
 * @param {T[]} items
 * @param {number} concurrency
 * @param {(item: T, index: number) => Promise<R>} worker
 * @param {AbortSignal | null | undefined} [signal]
 * @returns {Promise<R[]>}
 */
export async function runConcurrently(items, concurrency, worker, signal = null) {
  if (!Array.isArray(items) || items.length === 0) {
    return []
  }

  let workerCount = Math.trunc(Number(concurrency) || 1)
  if (workerCount < 1) {
    workerCount = 1
  }
  if (workerCount > items.length) {
    workerCount = items.length
  }

  const results = new Array(items.length)
  let nextIndex = 0
  let firstError = null

  async function runWorker() {
    while (true) {
      if (firstError !== null) {
        return
      }
      if (signal && signal.aborted) {
        firstError = new HttpError(409, '分析已停止', 'cancelled')
        return
      }
      const currentIndex = nextIndex
      if (currentIndex >= items.length) {
        return
      }
      nextIndex += 1

      try {
        results[currentIndex] = await worker(items[currentIndex], currentIndex)
      } catch (error) {
        if (firstError === null) {
          firstError = error
        }
        return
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
