/**
 * 个人采集与分析任务状态持久化服务。
 * 所有任务均绑定 user_id，使用 Prisma Client 管理状态流转：
 * running -> succeeded / failed / cancelled。
 */

import { getPrisma, serializeDateTimeValue } from '../db.js'

const VALID_TASK_STATUSES = new Set(['running', 'succeeded', 'failed', 'cancelled'])

/**
 * 格式化数据库任务记录为接口返回对象。
 * @param {Record<string, any>} row
 */
export function formatTaskRecord(row) {
  let finishedAt = null
  if (row.finished_at !== null && row.finished_at !== undefined) {
    finishedAt = String(serializeDateTimeValue(row.finished_at))
  }

  return {
    id: Number(row.id),
    bvid: String(row.bvid || ''),
    task_type: String(row.task_type || ''),
    status: String(row.status || ''),
    message: String(row.message || ''),
    error_message: String(row.error_message || ''),
    started_at: String(serializeDateTimeValue(row.started_at)),
    finished_at: finishedAt,
  }
}

/**
 * 创建一条运行中的任务记录；未登录用户（userId 为 null）不入库并返回 null。
 * @param {{ userId: number | null | undefined, bvid: string, taskType: string, message?: string }} params
 * @returns {Promise<bigint | null>}
 */
export async function createRunningTask({ userId, bvid, taskType, message = '' }) {
  if (userId === null || userId === undefined) {
    return null
  }

  const prisma = getPrisma()
  const created = await prisma.videoTask.create({
    data: {
      user_id: BigInt(userId),
      bvid,
      task_type: taskType,
      status: 'running',
      message: String(message || '').slice(0, 255),
      error_message: '',
      started_at: new Date(),
    },
    select: { id: true },
  })
  return created.id
}

/**
 * 更新任务终态（succeeded / failed / cancelled）。
 * @param {bigint | null} taskId
 * @param {{ status: 'succeeded' | 'failed' | 'cancelled', message?: string, errorMessage?: string }} params
 */
export async function finishTask(taskId, { status, message = '', errorMessage = '' }) {
  if (!taskId) {
    return
  }

  const prisma = getPrisma()
  await prisma.videoTask.update({
    where: { id: taskId },
    data: {
      status,
      message: String(message || '').slice(0, 255),
      error_message: String(errorMessage || ''),
      finished_at: new Date(),
    },
  })
}

/**
 * 服务启动时将上次进程异常退出残留的 running 任务统一标记为 failed。
 * @returns {Promise<number>}
 */
export async function markInterruptedTasksOnStartup() {
  const prisma = getPrisma()
  const result = await prisma.videoTask.updateMany({
    where: { status: 'running' },
    data: {
      status: 'failed',
      message: '任务因服务重启中断',
      error_message: '服务重启，运行中的任务已中断',
      finished_at: new Date(),
    },
  })
  return result.count
}

/**
 * 查询当前登录用户的任务列表（按 id 降序，严格按 user_id 隔离）。
 * @param {number} userId
 * @param {{ bvid?: string, status?: string, limit?: number }} [filters]
 */
export async function listUserTasks(userId, filters = {}) {
  const prisma = getPrisma()
  const where = {
    user_id: BigInt(userId),
  }

  if (typeof filters.bvid === 'string' && filters.bvid.trim()) {
    where.bvid = filters.bvid.trim()
  }

  if (typeof filters.status === 'string' && filters.status.trim()) {
    const normalizedStatus = filters.status.trim()
    if (VALID_TASK_STATUSES.has(normalizedStatus)) {
      where.status = normalizedStatus
    }
  }

  let take = 50
  if (typeof filters.limit === 'number' && Number.isInteger(filters.limit)) {
    take = Math.max(1, Math.min(200, filters.limit))
  }

  const rows = await prisma.videoTask.findMany({
    where,
    orderBy: { id: 'desc' },
    take,
  })

  const items = []
  for (const row of rows) {
    items.push(formatTaskRecord(row))
  }

  return {
    items,
    total: items.length,
  }
}

/**
 * 查询当前登录用户的单条任务状态（严格校验 user_id 归属）。
 * @param {number} userId
 * @param {bigint} taskId
 */
export async function getUserTaskById(userId, taskId) {
  const prisma = getPrisma()
  const row = await prisma.videoTask.findFirst({
    where: {
      id: taskId,
      user_id: BigInt(userId),
    },
  })

  if (!row) {
    return null
  }

  return formatTaskRecord(row)
}

/**
 * 清空当前登录用户的全部任务记录（严格按 user_id 隔离，不删除正在运行中的任务）。
 * @param {number} userId
 * @returns {Promise<number>}
 */
export async function clearUserTasks(userId) {
  const prisma = getPrisma()
  const result = await prisma.videoTask.deleteMany({
    where: {
      user_id: BigInt(userId),
      status: { not: 'running' },
    },
  })
  return result.count
}
