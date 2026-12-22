/**
 * Python 子进程桥接与取消控制服务。
 * 统一管理 B 站采集脚本与 Python 分析/入库桥接脚本的生命周期、超时和取消。
 */

import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import readline from 'node:readline'
import { PYTHON_CONFIG, ROOT_DIR } from '../config.js'
import { HttpError } from '../errors.js'

const WORKERS_DIR = path.join(ROOT_DIR, 'workers')
const VIDEO_WORKER_SCRIPT = path.join(WORKERS_DIR, 'bilibili_worker.py')
const SEARCH_WORKER_SCRIPT = path.join(WORKERS_DIR, 'bilibili_search_worker.py')
const UP_WORKER_SCRIPT = path.join(WORKERS_DIR, 'bilibili_up_worker.py')
const LOGIN_WORKER_SCRIPT = path.join(WORKERS_DIR, 'bilibili_login_worker.py')
const BRIDGE_WORKER_SCRIPT = path.join(WORKERS_DIR, 'python_bridge.py')

const CRAWLER_RESULT_PREFIX = 'CRAWLER_RESULT='
const WORKER_RESULT_PREFIX = 'WORKER_RESULT='
const VALID_PARTS = new Set(['info', 'comments', 'danmaku', 'subtitles'])

/** @type {Map<string, import('node:child_process').ChildProcess>} */
const activeProcesses = new Map()
/** @type {Map<string, boolean>} */
const cancelFlags = new Map()
/** @type {Map<string, number | null>} */
const cancelOwners = new Map()

// 常驻 Python 桥接进程状态：复用 jieba 词典、分类 TF-IDF 矩阵和向量模型，消除冷启动开销。
let daemonProcess = null
let daemonReqSeq = 0
/** @type {Map<number, { resolve: Function, reject: Function, timer: NodeJS.Timeout, actionLabel: string }>} */
const daemonPending = new Map()
/** @type {Map<string, number>} */
const daemonActiveByCancelKey = new Map()

/**
 * 清理常驻 Python 桥接进程，并将所有未完成请求标记失败。
 * @param {string} reason
 */
function failAllDaemonPending(reason) {
  for (const [reqId, entry] of daemonPending.entries()) {
    clearTimeout(entry.timer)
    if (
      entry.cancelKey
      && daemonActiveByCancelKey.get(entry.cancelKey) === reqId
    ) {
      daemonActiveByCancelKey.delete(entry.cancelKey)
    }
    entry.reject(new HttpError(502, `${entry.actionLabel}失败：${reason}`))
    daemonPending.delete(reqId)
  }
}

/**
 * 关闭常驻 Python 桥接进程（用于服务优雅退出或测试清理）。
 */
export function closePythonDaemon() {
  if (daemonProcess) {
    const proc = daemonProcess
    daemonProcess = null
    failAllDaemonPending('桥接服务已关闭')
    terminateChildProcess(proc)
  }
}

/**
 * 启动或复用常驻 Python 桥接子进程。
 * @returns {import('node:child_process').ChildProcess}
 */
function ensurePythonDaemon() {
  if (daemonProcess && daemonProcess.exitCode === null && !daemonProcess.killed) {
    return daemonProcess
  }

  const env = {
    ...process.env,
    PYTHONUTF8: '1',
    PYTHONIOENCODING: 'utf-8',
    BILIBILI_CRAWLER_DIR: PYTHON_CONFIG.crawlerDir,
  }

  const child = spawn(
    PYTHON_CONFIG.executable,
    [BRIDGE_WORKER_SCRIPT, '--daemon'],
    {
      cwd: ROOT_DIR,
      env,
      stdio: ['pipe', 'pipe', 'pipe'],
    },
  )

  daemonProcess = child

  if (child.stdin) {
    child.stdin.on('error', () => {
      // 子进程提前退出会导致异步 write EOF / EPIPE，交由 close 事件统一清理待处理请求。
    })
  }

  const rl = readline.createInterface({
    input: child.stdout,
    crlfDelay: Infinity,
  })

  rl.on('line', (line) => {
    const markerIndex = line.indexOf(WORKER_RESULT_PREFIX)
    if (markerIndex < 0) {
      return
    }

    const payloadText = line.slice(markerIndex + WORKER_RESULT_PREFIX.length).trim()
    let parsed
    try {
      parsed = JSON.parse(payloadText)
    } catch {
      return
    }

    const reqId = parsed.id
    const entry = daemonPending.get(reqId)
    if (!entry) {
      return
    }

    clearTimeout(entry.timer)
    daemonPending.delete(reqId)
    if (
      entry.cancelKey
      && daemonActiveByCancelKey.get(entry.cancelKey) === reqId
    ) {
      daemonActiveByCancelKey.delete(entry.cancelKey)
    }
    entry.resolve(parsed)
  })

  child.on('error', (error) => {
    if (daemonProcess === child) {
      daemonProcess = null
    }
    failAllDaemonPending(`无法启动常驻桥接进程：${error.message}`)
  })

  child.on('close', () => {
    if (daemonProcess === child) {
      daemonProcess = null
    }
    failAllDaemonPending('常驻桥接进程意外退出')
  })

  // 允许 Node.js 在没有活跃 HTTP 服务器时正常退出（例如单元测试结束）。
  child.unref()
  return child
}

/**
 * 预热常驻 Python 桥接进程（服务启动时后台调用，首次业务请求零冷启动等待）。
 */
export function warmupPythonDaemon() {
  callPythonDaemon('warmup', {}, '桥接预热').catch(() => {
    // 预热失败不阻断服务启动，后续请求会按需重试。
  })
}

/**
 * 通过常驻 Python 守护进程执行高频桥接调用（毫秒级响应）。
 * @param {string} action
 * @param {Record<string, any>} payload
 * @param {string} actionLabel
 */
function callPythonDaemon(action, payload, actionLabel, cancelKey = null) {
  if (cancelKey && cancelFlags.get(cancelKey) === true) {
    return Promise.reject(new HttpError(409, '分析已停止', 'cancelled'))
  }

  const child = ensurePythonDaemon()
  const timeoutMs = Math.max(1000, Math.round(PYTHON_CONFIG.timeoutSeconds * 1000))
  daemonReqSeq += 1
  const reqId = daemonReqSeq

  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      if (!daemonPending.has(reqId)) {
        return
      }
      daemonPending.delete(reqId)
      if (
        cancelKey
        && daemonActiveByCancelKey.get(cancelKey) === reqId
      ) {
        daemonActiveByCancelKey.delete(cancelKey)
      }
      reject(new HttpError(502, `${actionLabel}超时（${PYTHON_CONFIG.timeoutSeconds} 秒）`))
      const process = daemonProcess
      if (process) {
        daemonProcess = null
        failAllDaemonPending(`${actionLabel}超时，桥接进程已重启`)
        terminateChildProcess(process)
        if (action !== 'warmup') {
          warmupPythonDaemon()
        }
      }
    }, timeoutMs)

    daemonPending.set(reqId, {
      resolve,
      reject,
      timer,
      actionLabel,
      cancelKey,
    })
    if (cancelKey) {
      daemonActiveByCancelKey.set(cancelKey, reqId)
    }

    try {
      child.stdin.write(
        `${JSON.stringify({ id: reqId, action, payload })}\n`,
        'utf-8',
      )
    } catch (error) {
      clearTimeout(timer)
      daemonPending.delete(reqId)
      if (
        cancelKey
        && daemonActiveByCancelKey.get(cancelKey) === reqId
      ) {
        daemonActiveByCancelKey.delete(cancelKey)
      }
      reject(new HttpError(502, `${actionLabel}写入失败：${error.message}`))
    }
  })
}

/**
 * 生成单个视频任务的取消键。
 * @param {string} bvid
 * @returns {string}
 */
export function videoCancelKey(bvid) {
  return `video:${bvid}`
}

/**
 * 为一次新的视频采集/分析任务重置取消标记并记录任务归属用户。
 * @param {string} key
 * @param {number | null} [ownerUserId]
 */
export function resetCancelToken(key, ownerUserId = null) {
  cancelFlags.set(key, false)
  cancelOwners.set(key, ownerUserId)
}

/**
 * 清理已完成任务的取消状态、归属用户与进程引用。
 * @param {string} key
 */
export function clearCancelToken(key) {
  cancelFlags.delete(key)
  cancelOwners.delete(key)
  activeProcesses.delete(key)
}

/**
 * 若当前任务已被停止，则抛出 409 取消错误。
 * @param {string} key
 */
export function raiseIfCancelled(key) {
  if (cancelFlags.get(key) === true) {
    throw new HttpError(409, '分析已停止', 'cancelled')
  }
}

/**
 * 尝试温和停止并在超时后强制结束子进程。
 * @param {import('node:child_process').ChildProcess} child
 */
function terminateChildProcess(child) {
  if (!child || child.exitCode !== null || child.killed) {
    return
  }

  try {
    child.kill('SIGTERM')
  } catch {
    // 进程可能已退出，忽略即可
  }

  setTimeout(() => {
    if (child.exitCode === null) {
      try {
        child.kill('SIGKILL')
      } catch {
        // 忽略已退出错误
      }
    }
  }, 2000).unref()
}

/**
 * 停止指定视频正在执行的采集或分析子进程（校验任务归属用户）。
 * @param {string} bvid
 * @param {number | null} [requesterUserId]
 * @returns {boolean} 是否存在正在运行的任务被停止
 */
export function cancelVideoCrawl(bvid, requesterUserId = null) {
  const key = videoCancelKey(bvid)
  const ownerUserId = cancelOwners.get(key)
  if (
    ownerUserId !== undefined &&
    ownerUserId !== null &&
    requesterUserId !== null &&
    ownerUserId !== requesterUserId
  ) {
    throw new HttpError(403, '无权停止其他用户发起的任务')
  }

  if (cancelFlags.has(key)) {
    cancelFlags.set(key, true)
  }

  const child = activeProcesses.get(key)
  if (child && child.exitCode === null && !child.killed) {
    terminateChildProcess(child)
    return true
  }

  const daemonReqId = daemonActiveByCancelKey.get(key)
  if (daemonReqId !== undefined) {
    const entry = daemonPending.get(daemonReqId)
    if (entry) {
      clearTimeout(entry.timer)
      daemonPending.delete(daemonReqId)
      daemonActiveByCancelKey.delete(key)
      entry.reject(new HttpError(409, '分析已停止', 'cancelled'))
      const process = daemonProcess
      if (process) {
        daemonProcess = null
        failAllDaemonPending('桥接进程已取消并重启')
        terminateChildProcess(process)
        warmupPythonDaemon()
      }
      return true
    }
  }

  return false
}

/**
 * 从子进程标准输出中提取带指定前缀的最后一条 JSON 结果。
 * @param {string} stdout
 * @param {string} prefix
 * @returns {Record<string, any> | null}
 */
export function parsePrefixedResult(stdout, prefix) {
  const text = stdout || ''
  const markerIndex = text.lastIndexOf(prefix)
  if (markerIndex < 0) {
    return null
  }

  const payload = text.slice(markerIndex + prefix.length).trim()
  try {
    return JSON.parse(payload)
  } catch (error) {
    throw new HttpError(502, `采集子进程返回了无法解析的结果：${error.message}`)
  }
}

/**
 * 通用 Python 子进程执行器。
 * @param {object} options
 * @param {string} options.scriptPath
 * @param {string[]} options.args
 * @param {string} options.cwd
 * @param {string} options.actionLabel
 * @param {string} options.resultPrefix
 * @param {string | null} [options.cancelKey]
 * @param {string | null} [options.stdinPayload]
 * @returns {Promise<Record<string, any>>}
 */
function runPythonProcess(options) {
  const {
    scriptPath,
    args,
    cwd,
    actionLabel,
    resultPrefix,
    cancelKey = null,
    stdinPayload = null,
    timeoutSeconds = PYTHON_CONFIG.timeoutSeconds,
    extraEnv = null,
  } = options

  const timeoutMs = Math.max(1000, Math.round(timeoutSeconds * 1000))
  const env = {
    ...process.env,
    PYTHONUTF8: '1',
    PYTHONIOENCODING: 'utf-8',
    BILIBILI_CRAWLER_DIR: PYTHON_CONFIG.crawlerDir,
  }
  if (extraEnv && typeof extraEnv === 'object') {
    Object.assign(env, extraEnv)
  }

  if (cancelKey && cancelFlags.get(cancelKey) === true) {
    return Promise.reject(new HttpError(409, '分析已停止', 'cancelled'))
  }

  return new Promise((resolve, reject) => {
    let settled = false
    let timedOut = false
    let stdout = ''
    let stderr = ''

    const finishError = (httpError) => {
      if (settled) {
        return
      }
      settled = true
      reject(httpError)
    }

    const finishSuccess = (result) => {
      if (settled) {
        return
      }
      settled = true
      resolve(result)
    }

    const child = spawn(PYTHON_CONFIG.executable, [scriptPath, ...args], {
      cwd,
      env,
      stdio: ['pipe', 'pipe', 'pipe'],
    })

    if (cancelKey) {
      activeProcesses.set(cancelKey, child)
    }

    const timer = setTimeout(() => {
      timedOut = true
      terminateChildProcess(child)
    }, timeoutMs)

    child.stdout.setEncoding('utf-8')
    child.stderr.setEncoding('utf-8')
    child.stdout.on('data', (chunk) => {
      stdout += chunk
    })
    child.stderr.on('data', (chunk) => {
      stderr += chunk
    })

    child.on('error', (error) => {
      clearTimeout(timer)
      if (cancelKey && activeProcesses.get(cancelKey) === child) {
        activeProcesses.delete(cancelKey)
      }
      finishError(new HttpError(502, `无法启动采集进程：${error.message}`))
    })

    child.on('close', () => {
      clearTimeout(timer)
      if (cancelKey && activeProcesses.get(cancelKey) === child) {
        activeProcesses.delete(cancelKey)
      }

      if (cancelKey && cancelFlags.get(cancelKey) === true) {
        finishError(new HttpError(409, '分析已停止', 'cancelled'))
        return
      }

      if (timedOut) {
        finishError(
          new HttpError(
            502,
            `${actionLabel}超时（${PYTHON_CONFIG.timeoutSeconds} 秒）`,
          ),
        )
        return
      }

      let parsed
      try {
        parsed = parsePrefixedResult(stdout, resultPrefix)
      } catch (error) {
        finishError(error)
        return
      }

      if (parsed === null) {
        const stderrText = stderr.trim()
        const stdoutText = stdout.trim()
        let detail = `${actionLabel}进程没有返回结果`
        if (stderrText) {
          detail = stderrText
        } else if (stdoutText) {
          detail = stdoutText
        }
        const trimmedDetail = detail.slice(-1500)
        finishError(
          new HttpError(502, `${actionLabel}进程执行失败：${trimmedDetail}`),
        )
        return
      }

      finishSuccess(parsed)
    })

    if (child.stdin) {
      child.stdin.on('error', () => {
        // 子进程提前退出会导致异步 write EOF / EPIPE，交由 close 事件统一返回 502。
      })
    }

    if (stdinPayload !== null) {
      child.stdin.write(stdinPayload, 'utf-8')
    }
    child.stdin.end()
  })
}

/**
 * 确保 bilibili 爬虫目录存在。
 */
function ensureCrawlerDirExists() {
  if (!fs.existsSync(PYTHON_CONFIG.crawlerDir)) {
    throw new HttpError(
      502,
      `找不到 bilibili 采集目录：${PYTHON_CONFIG.crawlerDir}`,
    )
  }
}

/**
 * 把爬虫子进程返回的业务错误转换成对应的 HTTP 状态码。
 * @param {Record<string, any>} result
 * @param {string} defaultMessage
 */
function assertCrawlerResultOk(result, defaultMessage) {
  if (result && result.ok) {
    return
  }

  let message = defaultMessage
  if (result && typeof result.error === 'string' && result.error) {
    message = result.error
  }

  let code = 'crawl_failed'
  if (result && typeof result.error_code === 'string' && result.error_code) {
    code = result.error_code
  }

  if (code === 'bilibili_login_invalid') {
    throw new HttpError(503, message, code)
  }

  throw new HttpError(502, message, code)
}

/**
 * 采集单个视频的指定数据类别。
 * @param {string} bvid
 * @param {string[]} parts
 * @param {string} userCookie
 */
export async function crawlVideo(bvid, parts, userCookie) {
  ensureCrawlerDirExists()

  const uniqueParts = Array.from(new Set(parts))
  for (const part of uniqueParts) {
    if (!VALID_PARTS.has(part)) {
      throw new HttpError(400, `不支持的采集类型：${part}`)
    }
  }

  const result = await runPythonProcess({
    scriptPath: VIDEO_WORKER_SCRIPT,
    args: [bvid, ...uniqueParts],
    cwd: PYTHON_CONFIG.crawlerDir,
    actionLabel: `视频 ${bvid} 采集`,
    resultPrefix: CRAWLER_RESULT_PREFIX,
    cancelKey: videoCancelKey(bvid),
    extraEnv: {
      BILIBILI_USER_COOKIE: userCookie,
    },
  })

  assertCrawlerResultOk(result, '视频采集失败')
  return result
}

/**
 * 抓取关键词的全部 B 站视频搜索结果。
 * @param {string} keyword
 * @param {string} userCookie
 */
export async function fetchAllBilibiliSearchVideos(keyword, userCookie) {
  ensureCrawlerDirExists()

  const trimmed = String(keyword || '').trim()
  if (!trimmed) {
    throw new HttpError(400, '搜索关键词不能为空')
  }

  const result = await runPythonProcess({
    scriptPath: SEARCH_WORKER_SCRIPT,
    args: ['--keyword', trimmed, '--page-size', '50', '--all-pages'],
    cwd: PYTHON_CONFIG.crawlerDir,
    actionLabel: `关键词全量搜索 ${trimmed}`,
    resultPrefix: CRAWLER_RESULT_PREFIX,
    extraEnv: {
      BILIBILI_USER_COOKIE: userCookie,
    },
  })

  assertCrawlerResultOk(result, 'B 站关键词搜索失败')
  return result
}

/**
 * 采集指定 UP 主的全部公开视频。
 * @param {number} mid
 * @param {string} userCookie
 */
export async function fetchUpVideos(mid, userCookie) {
  ensureCrawlerDirExists()

  if (!Number.isInteger(mid) || mid <= 0) {
    throw new HttpError(400, 'UP 主 MID 必须大于 0')
  }

  const result = await runPythonProcess({
    scriptPath: UP_WORKER_SCRIPT,
    args: ['--mid', String(mid)],
    cwd: PYTHON_CONFIG.crawlerDir,
    actionLabel: `UP 主 ${mid} 视频采集`,
    resultPrefix: CRAWLER_RESULT_PREFIX,
    extraEnv: {
      BILIBILI_USER_COOKIE: userCookie,
    },
  })

  assertCrawlerResultOk(result, 'B 站 UP 主视频采集失败')
  return result
}

/**
 * 调用 Python 桥接脚本执行入库、分析或 NLP 计算。
 * 非取消类任务直接复用常驻守护进程，避免 Python 冷启动耗时；
 * 可被中途取消的单视频任务使用独立子进程，便于随时终止而不影响其他请求。
 * @param {string} action
 * @param {Record<string, any>} payload
 * @param {string} actionLabel
 * @param {string | null} [cancelKey]
 */
async function callPythonBridge(action, payload, actionLabel, cancelKey = null) {
  let result
  if (cancelKey) {
    result = await runPythonProcess({
      scriptPath: BRIDGE_WORKER_SCRIPT,
      args: [],
      cwd: ROOT_DIR,
      actionLabel,
      resultPrefix: WORKER_RESULT_PREFIX,
      cancelKey,
      stdinPayload: JSON.stringify({ action, payload }),
    })
  } else {
    result = await callPythonDaemon(action, payload, actionLabel)
  }

  if (!result || !result.ok) {
    let message = `${actionLabel}失败`
    if (result && typeof result.error === 'string' && result.error) {
      message = result.error
    }
    throw new HttpError(500, message)
  }

  return result
}

/**
 * 调用 Python 纯 NLP 计算弹幕情感与字幕关键词（不接触数据库）。
 * @param {string} bvid
 * @param {string[]} danmakuContents
 * @param {Array<{ language: string, content: string }>} subtitleItems
 */
export async function analyzeVideoContentInPython(
  bvid,
  danmakuContents,
  subtitleItems,
) {
  const actionLabel = `视频 ${bvid} NLP 内容分析`
  const response = await callPythonDaemon(
    'analyze_video_content',
    {
      danmaku_contents: danmakuContents,
      subtitle_rows: subtitleItems,
    },
    actionLabel,
    videoCancelKey(bvid),
  )

  if (!response || !response.ok) {
    let message = `${actionLabel}失败`
    if (response && typeof response.error === 'string' && response.error) {
      message = response.error
    }
    throw new HttpError(500, message)
  }

  return response
}

/**
 * 使用 jieba + TF-IDF 对用户查询词进行学习方向分类。
 * @param {string} query
 */
export async function classifyQueryInPython(query) {
  return callPythonBridge(
    'classify_query',
    { query },
    '学习方向分类',
  )
}

/**
 * 使用语义向量或 TF-IDF 计算单视频与查询词的匹配度分（不接触数据库）。
 * @param {Record<string, any>} payload
 */
export async function computeRelevanceInPython(payload) {
  const bvid = payload.bvid || ''
  return callPythonBridge(
    'compute_relevance',
    payload,
    `视频 ${bvid} 匹配度计算`,
  )
}

/**
 * 调用本机 Playwright 浏览器登录 Bilibili 并自动提取 Cookie。
 * 同一用户同时仅允许打开一个登录窗口，避免连点弹出多个浏览器。
 * @param {number} userId
 * @param {number} [timeoutSeconds]
 */
export async function loginBilibiliInBrowser(userId, timeoutSeconds = 300) {
  const cancelKey = `bilibili-login:${userId}`
  if (activeProcesses.has(cancelKey)) {
    throw new HttpError(409, '浏览器登录窗口已打开，请先完成或关闭当前登录')
  }

  const safeTimeout = Math.max(30, Math.min(600, Math.round(timeoutSeconds)))
  cancelFlags.delete(cancelKey)

  const result = await runPythonProcess({
    scriptPath: LOGIN_WORKER_SCRIPT,
    args: ['--timeout', String(safeTimeout), '--poll-interval', '10'],
    cwd: ROOT_DIR,
    actionLabel: 'Bilibili 浏览器登录',
    resultPrefix: CRAWLER_RESULT_PREFIX,
    cancelKey,
    timeoutSeconds: safeTimeout + 15,
  })

  if (!result || !result.ok) {
    let message = 'Bilibili 浏览器登录失败'
    if (result && typeof result.error === 'string' && result.error) {
      message = result.error
    }

    if (result && result.error_code === 'browser_closed') {
      throw new HttpError(400, message)
    }
    if (result && result.error_code === 'login_timeout') {
      throw new HttpError(408, message)
    }
    throw new HttpError(502, message)
  }

  return result
}
