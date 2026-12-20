/**
 * Prisma MySQL 客户端管理与字段序列化工具。
 * 表结构与索引由 prisma/schema.prisma 统一维护（通过 prisma db push 同步）。
 */

import { PrismaClient } from '@prisma/client'
import { MYSQL_CONFIG } from './config.js'

let prismaClient = null

/**
 * 根据根目录 .env 中的 MySQL 配置拼装 Prisma 连接串。
 * 若环境变量已显式设置 DATABASE_URL，则优先使用。
 * @returns {string}
 */
export function buildDatabaseUrl() {
  if (process.env.DATABASE_URL && process.env.DATABASE_URL.trim()) {
    return process.env.DATABASE_URL.trim()
  }

  const user = encodeURIComponent(MYSQL_CONFIG.user)
  const password = encodeURIComponent(MYSQL_CONFIG.password)
  const host = MYSQL_CONFIG.host
  const port = MYSQL_CONFIG.port
  const database = encodeURIComponent(MYSQL_CONFIG.database)

  return `mysql://${user}:${password}@${host}:${port}/${database}?connection_limit=20`
}

/**
 * 获取单例 PrismaClient 实例。
 * @returns {import('@prisma/client').PrismaClient}
 */
export function getPrisma() {
  if (!prismaClient) {
    prismaClient = new PrismaClient({
      datasources: {
        db: {
          url: buildDatabaseUrl(),
        },
      },
    })
  }

  return prismaClient
}

/**
 * 启动时验证 Prisma 数据库连接可用。
 */
export async function connectDatabase() {
  const prisma = getPrisma()
  await prisma.$connect()
}

/**
 * 关闭 Prisma 数据库连接（用于优雅退出或测试清理）。
 */
export async function closePrisma() {
  if (prismaClient) {
    const activeClient = prismaClient
    prismaClient = null
    await activeClient.$disconnect()
  }
}

/**
 * 把 Date 对象格式化为 YYYY-MM-DD HH:MM:SS。
 * @param {Date} date
 * @returns {string}
 */
export function formatDateTime(date) {
  const year = String(date.getFullYear())
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  const hours = String(date.getHours()).padStart(2, '0')
  const minutes = String(date.getMinutes()).padStart(2, '0')
  const seconds = String(date.getSeconds()).padStart(2, '0')
  return `${year}-${month}-${day} ${hours}:${minutes}:${seconds}`
}

/**
 * 统一序列化数据库返回的字段值（Date、BigInt、Prisma Decimal）。
 * @param {unknown} value
 * @returns {unknown}
 */
export function serializeDateTimeValue(value) {
  if (value instanceof Date) {
    return formatDateTime(value)
  }
  if (typeof value === 'bigint') {
    return Number(value)
  }
  if (
    value !== null
    && typeof value === 'object'
    && typeof value.toNumber === 'function'
  ) {
    return value.toNumber()
  }
  return value
}

/**
 * 把 Prisma 查询返回的行对象序列化为可直接 JSON 化的普通对象。
 * @param {Record<string, any>} row
 * @returns {Record<string, any>}
 */
export function serializeRow(row) {
  const result = {}
  for (const [key, value] of Object.entries(row)) {
    result[key] = serializeDateTimeValue(value)
  }
  return result
}
