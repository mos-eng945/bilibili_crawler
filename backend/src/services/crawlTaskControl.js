/**
 * 单视频采集与分析任务的取消控制服务（基于 AbortController，纯 JS）。
 */

import { HttpError } from '../errors.js'

/** @type {Map<string, boolean>} */
const cancelFlags = new Map()
/** @type {Map<string, number | null>} */
const cancelOwners = new Map()
/** @type {Map<string, AbortController>} */
const activeControllers = new Map()

/**
 * 生成单个视频任务的取消键。
 * @param {string} bvid
 * @returns {string}
 */
export function videoCancelKey(bvid) {
  return `video:${bvid}`
}

/**
 * 为一次新的视频采集/分析任务重置取消标记、归属用户和 AbortController。
 * @param {string} key
 * @param {number | null} [ownerUserId]
 * @returns {AbortSignal}
 */
export function resetCancelToken(key, ownerUserId = null) {
  const controller = new AbortController()
  cancelFlags.set(key, false)
  cancelOwners.set(key, ownerUserId)
  activeControllers.set(key, controller)
  return controller.signal
}

/**
 * 获取当前任务对应的 AbortSignal。
 * @param {string} key
 * @returns {AbortSignal | null}
 */
export function getCancelSignal(key) {
  const controller = activeControllers.get(key)
  if (!controller) {
    return null
  }
  return controller.signal
}

/**
 * 清理已完成任务的取消状态、归属用户与 AbortController 引用。
 * @param {string} key
 */
export function clearCancelToken(key) {
  cancelFlags.delete(key)
  cancelOwners.delete(key)
  activeControllers.delete(key)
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
 * 停止指定视频正在执行的采集或分析任务（校验任务归属用户）。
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

  let stopped = false
  if (cancelFlags.has(key)) {
    cancelFlags.set(key, true)
    stopped = true
  }

  const controller = activeControllers.get(key)
  if (controller && !controller.signal.aborted) {
    controller.abort()
    stopped = true
  }

  return stopped
}
