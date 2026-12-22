/**
 * 后端配置加载模块。
 * 从根目录 .env 读取数据库连接与鉴权配置，并从 config/ 目录读取分类与推荐配置。
 */

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import yaml from 'js-yaml'

const currentDir = path.dirname(fileURLToPath(import.meta.url))
export const ROOT_DIR = path.resolve(currentDir, '..')
export const WORKSPACE_DIR = path.resolve(ROOT_DIR, '..')
export const ENV_FILE = path.join(ROOT_DIR, '.env')
export const CATEGORIES_FILE = path.join(ROOT_DIR, 'config', 'categories.yaml')
export const RECOMMEND_CONFIG_FILE = path.join(ROOT_DIR, 'config', 'recommend.yaml')

/**
 * 读取 .env 文件并填充尚未设置的进程环境变量。
 * @param {string} filePath
 */
function loadEnvFile(filePath) {
  if (!fs.existsSync(filePath)) {
    return
  }

  const content = fs.readFileSync(filePath, 'utf-8')
  const lines = content.split(/\r?\n/)

  for (const rawLine of lines) {
    const line = rawLine.trim()
    if (!line || line.startsWith('#') || !line.includes('=')) {
      continue
    }

    const separatorIndex = line.indexOf('=')
    const key = line.slice(0, separatorIndex).trim()
    let value = line.slice(separatorIndex + 1).trim()

    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1)
    }

    if (key && process.env[key] === undefined) {
      process.env[key] = value
    }
  }
}

loadEnvFile(ENV_FILE)

/**
 * 把环境变量安全地解析为整数。
 * @param {string | undefined} rawValue
 * @param {number} defaultValue
 * @returns {number}
 */
function parseIntEnv(rawValue, defaultValue) {
  if (rawValue === undefined || rawValue === '') {
    return defaultValue
  }

  const parsed = Number.parseInt(rawValue, 10)
  if (Number.isNaN(parsed)) {
    return defaultValue
  }

  return parsed
}

/**
 * 把环境变量安全地解析为浮点数。
 * @param {string | undefined} rawValue
 * @param {number} defaultValue
 * @returns {number}
 */
function parseFloatEnv(rawValue, defaultValue) {
  if (rawValue === undefined || rawValue === '') {
    return defaultValue
  }

  const parsed = Number.parseFloat(rawValue)
  if (Number.isNaN(parsed)) {
    return defaultValue
  }

  return parsed
}

export const SERVER_CONFIG = {
  host: process.env.HOST || '127.0.0.1',
  port: parseIntEnv(process.env.PORT, 8000),
}

/**
 * 解析布尔类型环境变量。
 * @param {string | undefined} rawValue
 * @param {boolean} defaultValue
 * @returns {boolean}
 */
function parseBoolEnv(rawValue, defaultValue) {
  if (rawValue === undefined || rawValue === '') {
    return defaultValue
  }

  const normalized = rawValue.trim().toLowerCase()
  if (normalized === 'true' || normalized === '1' || normalized === 'yes') {
    return true
  }
  if (normalized === 'false' || normalized === '0' || normalized === 'no') {
    return false
  }

  return defaultValue
}

const mysqlHost = process.env.MYSQL_HOST || '127.0.0.1'
let defaultAllowPublicKeyRetrieval = false
if (mysqlHost === '127.0.0.1' || mysqlHost === 'localhost' || mysqlHost === '::1') {
  defaultAllowPublicKeyRetrieval = true
}

export const MYSQL_CONFIG = {
  host: mysqlHost,
  port: parseIntEnv(process.env.MYSQL_PORT, 3306),
  user: process.env.MYSQL_USER || 'root',
  password: process.env.MYSQL_PASSWORD || '',
  database: process.env.MYSQL_DATABASE || 'bilibili',
  charset: process.env.MYSQL_CHARSET || 'utf8mb4',
  allowPublicKeyRetrieval: parseBoolEnv(
    process.env.MYSQL_ALLOW_PUBLIC_KEY_RETRIEVAL,
    defaultAllowPublicKeyRetrieval,
  ),
}

export const AUTH_CONFIG = {
  secretKey:
    process.env.JWT_SECRET_KEY || 'dev-secret-key-change-me-please-32-bytes',
  algorithm: 'HS256',
  expireDays: 7,
  defaultAvatar:
    process.env.DEFAULT_AVATAR || 'https://example.com/default-avatar.png',
}

export const PYTHON_CONFIG = {
  executable: process.env.PYTHON_EXECUTABLE || 'python',
  crawlerDir:
    process.env.BILIBILI_CRAWLER_DIR || path.join(WORKSPACE_DIR, 'crawler'),
  timeoutSeconds: parseFloatEnv(process.env.BILIBILI_CRAWL_TIMEOUT, 300),
}

const yamlFileCache = new Map()

/**
 * 按文件 mtime 缓存读取 YAML 文件，文件未变更时直接返回内存对象。
 * @param {string} filePath
 * @returns {Record<string, any> | null}
 */
function readYamlCached(filePath) {
  let stats
  try {
    stats = fs.statSync(filePath)
  } catch {
    yamlFileCache.delete(filePath)
    return null
  }

  const cached = yamlFileCache.get(filePath)
  if (cached && cached.mtimeMs === stats.mtimeMs) {
    return cached.data
  }

  const content = fs.readFileSync(filePath, 'utf-8')
  const parsed = yaml.load(content)
  let data = null
  if (parsed && typeof parsed === 'object') {
    data = parsed
  }

  yamlFileCache.set(filePath, { mtimeMs: stats.mtimeMs, data })
  return data
}

/**
 * 读取推荐配置文件 recommend.yaml（带 mtime 内存缓存）。
 * @returns {Record<string, any>}
 */
export function loadRecommendConfig() {
  const parsed = readYamlCached(RECOMMEND_CONFIG_FILE)
  if (!parsed) {
    return {}
  }

  return parsed
}

/**
 * 从推荐配置中读取指定小节的浮点数配置项。
 * @param {Record<string, any>} config
 * @param {string} section
 * @param {string} key
 * @param {number} defaultValue
 * @returns {number}
 */
export function getConfigFloat(config, section, key, defaultValue) {
  const sectionObj = config[section]
  if (!sectionObj || typeof sectionObj !== 'object') {
    return defaultValue
  }

  const rawValue = sectionObj[key]
  if (rawValue === undefined || rawValue === null) {
    return defaultValue
  }

  const parsed = Number(rawValue)
  if (Number.isNaN(parsed)) {
    return defaultValue
  }

  return parsed
}

/**
 * 读取学习方向分类和置信度阈值配置（带 mtime 内存缓存）。
 * @returns {{ categories: Array<Record<string, any>>, thresholds: Record<string, any> }}
 */
export function loadCategoriesConfig() {
  const data = readYamlCached(CATEGORIES_FILE)
  if (!data) {
    return { categories: [], thresholds: {} }
  }

  let categories = []
  if (Array.isArray(data.categories)) {
    categories = data.categories
  }

  let thresholds = {}
  if (data.thresholds && typeof data.thresholds === 'object') {
    thresholds = data.thresholds
  }

  return { categories, thresholds }
}

const DEFAULT_DEV_JWT_SECRET = 'dev-secret-key-change-me-please-32-bytes'

/**
 * 生产环境启动前强制校验安全密钥配置，防止使用弱默认值或复用同一密钥。
 */
export function validateProductionSecurityConfig() {
  if (process.env.NODE_ENV !== 'production') {
    return
  }

  const jwtSecret = String(process.env.JWT_SECRET_KEY || '').trim()
  if (!jwtSecret || jwtSecret === DEFAULT_DEV_JWT_SECRET || jwtSecret.length < 32) {
    throw new Error('生产环境必须在 .env 中配置不少于 32 字符的强随机 JWT_SECRET_KEY')
  }

  const cookieKey = String(process.env.COOKIE_ENCRYPTION_KEY || '').trim()
  if (!cookieKey || cookieKey.length < 32) {
    throw new Error('生产环境必须在 .env 中配置不少于 32 字符的独立 COOKIE_ENCRYPTION_KEY')
  }

  if (cookieKey === jwtSecret) {
    throw new Error('生产环境的 COOKIE_ENCRYPTION_KEY 不得与 JWT_SECRET_KEY 相同')
  }
}
