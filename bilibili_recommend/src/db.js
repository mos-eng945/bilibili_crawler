/**
 * MySQL 连接池、表结构初始化与时间序列化工具。
 */

import mysql from 'mysql2/promise'
import { MYSQL_CONFIG } from './config.js'

let pool = null

/**
 * 获取单例 MySQL 连接池。
 * @returns {import('mysql2/promise').Pool}
 */
export function getPool() {
  if (!pool) {
    pool = mysql.createPool({
      host: MYSQL_CONFIG.host,
      port: MYSQL_CONFIG.port,
      user: MYSQL_CONFIG.user,
      password: MYSQL_CONFIG.password,
      database: MYSQL_CONFIG.database,
      charset: MYSQL_CONFIG.charset,
      allowPublicKeyRetrieval: MYSQL_CONFIG.allowPublicKeyRetrieval,
      waitForConnections: true,
      connectionLimit: 20,
      queueLimit: 0,
      // 保留 DATETIME 原始字符串或按本地时间处理，避免时区偏移
      dateStrings: true,
    })
  }

  return pool
}

/**
 * 关闭数据库连接池（用于优雅退出或测试清理）。
 */
export async function closePool() {
  if (pool) {
    const activePool = pool
    pool = null
    await activePool.end()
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
 * 统一序列化数据库返回的时间字段。
 * @param {unknown} value
 * @returns {unknown}
 */
export function serializeDateTimeValue(value) {
  if (value instanceof Date) {
    return formatDateTime(value)
  }
  return value
}

/**
 * 把 MySQL 行对象中的所有 Date 字段转为标准字符串。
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

const CREATE_TABLE_STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS users (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    username VARCHAR(20) NOT NULL UNIQUE,
    password_hash VARCHAR(255) NOT NULL,
    avatar VARCHAR(512) NOT NULL DEFAULT '',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS login_attempts (
    username VARCHAR(20) PRIMARY KEY,
    fail_count INT NOT NULL DEFAULT 0,
    locked_until DATETIME NULL
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS search_history (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    user_id BIGINT NOT NULL,
    keyword VARCHAR(200) NOT NULL DEFAULT '',
    category_id VARCHAR(64) NOT NULL DEFAULT '',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    KEY idx_user_id (user_id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS videos (
    bvid VARCHAR(32) PRIMARY KEY,
    title TEXT,
    description TEXT,
    mid BIGINT DEFAULT 0,
    published_at DATETIME NULL,
    duration_seconds INT DEFAULT 0,
    tid INT DEFAULT 0,
    partition_name VARCHAR(64) DEFAULT '',
    cover_url VARCHAR(512) DEFAULT '',
    view_count BIGINT DEFAULT 0,
    like_count BIGINT DEFAULT 0,
    coin_count BIGINT DEFAULT 0,
    favorite_count BIGINT DEFAULT 0,
    share_count BIGINT DEFAULT 0,
    reply_count BIGINT DEFAULT 0,
    danmaku_count BIGINT DEFAULT 0,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    KEY idx_mid (mid),
    KEY idx_partition (partition_name)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS up_info (
    mid BIGINT PRIMARY KEY,
    up_name VARCHAR(255) DEFAULT '',
    face_url VARCHAR(512) DEFAULT '',
    follower_count BIGINT DEFAULT 0,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS video_tags (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    bvid VARCHAR(32) NOT NULL,
    tag VARCHAR(255) NOT NULL,
    UNIQUE KEY uk_bvid_tag (bvid, tag),
    KEY idx_tag (tag)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS danmaku (
    id BIGINT PRIMARY KEY,
    bvid VARCHAR(32) NOT NULL,
    cid BIGINT DEFAULT 0,
    time_text VARCHAR(32) DEFAULT '',
    weight INT DEFAULT 1,
    content TEXT,
    hash VARCHAR(64) DEFAULT '',
    send_time DATETIME NULL,
    pool INT DEFAULT 0,
    KEY idx_bvid (bvid),
    KEY idx_bvid_cid (bvid, cid)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS comments (
    rpid BIGINT PRIMARY KEY,
    bvid VARCHAR(32) NOT NULL,
    mid BIGINT DEFAULT 0,
    user_name VARCHAR(255) DEFAULT '',
    user_level INT DEFAULT 0,
    sex VARCHAR(16) DEFAULT '',
    vip TINYINT DEFAULT 0,
    message TEXT,
    ctime_text VARCHAR(64) DEFAULT '',
    ctime DATETIME NULL,
    like_count BIGINT DEFAULT 0,
    reply_count BIGINT DEFAULT 0,
    state INT DEFAULT 0,
    ip_location VARCHAR(64) DEFAULT '',
    image_urls TEXT,
    KEY idx_bvid (bvid)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS subtitles (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    bvid VARCHAR(32) NOT NULL,
    cid BIGINT DEFAULT 0,
    page INT DEFAULT 0,
    language VARCHAR(32) NOT NULL DEFAULT '',
    language_name VARCHAR(64) NOT NULL DEFAULT '',
    start_time DECIMAL(12, 3) DEFAULT 0,
    end_time DECIMAL(12, 3) DEFAULT 0,
    content TEXT,
    UNIQUE KEY uk_subtitle (bvid, cid, page, language, start_time),
    KEY idx_bvid (bvid)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS video_categories (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    bvid VARCHAR(32) NOT NULL,
    category_id VARCHAR(64) NOT NULL,
    score INT DEFAULT 0,
    UNIQUE KEY uk_bvid_category (bvid, category_id),
    KEY idx_category (category_id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS video_texts (
    bvid VARCHAR(32) PRIMARY KEY,
    video_text TEXT,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS video_scores (
    bvid VARCHAR(32) PRIMARY KEY,
    popularity DOUBLE NULL,
    sentiment DOUBLE NULL,
    comment_quality DOUBLE NULL,
    danmaku_count INT DEFAULT 0,
    comment_count INT DEFAULT 0,
    subtitle_count INT DEFAULT 0,
    keywords TEXT,
    category_hint VARCHAR(64) NULL,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS video_embeddings (
    bvid VARCHAR(32) PRIMARY KEY,
    embedding BLOB,
    dimension INT DEFAULT 0,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS recommend_search_videos (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    query_keyword VARCHAR(200) NOT NULL,
    bilibili_order INT DEFAULT 0,
    bvid VARCHAR(32) NOT NULL,
    title TEXT,
    description TEXT,
    mid BIGINT DEFAULT 0,
    up_name VARCHAR(255) DEFAULT '',
    partition_name VARCHAR(64) DEFAULT '',
    tags TEXT,
    duration_seconds INT DEFAULT 0,
    cover_url VARCHAR(512) DEFAULT '',
    view_count BIGINT DEFAULT 0,
    like_count BIGINT DEFAULT 0,
    comment_count BIGINT DEFAULT 0,
    favorite_count BIGINT DEFAULT 0,
    danmaku_count BIGINT DEFAULT 0,
    published_at VARCHAR(64) DEFAULT '',
    sentiment DOUBLE DEFAULT 0,
    comment_quality DOUBLE DEFAULT 0,
    comprehensive_score DOUBLE DEFAULT 0,
    category_ids VARCHAR(512) DEFAULT '',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    KEY idx_search_keyword (query_keyword),
    KEY idx_search_bvid (bvid)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
]

const PERFORMANCE_INDEXES = [
  {
    table: 'recommend_search_videos',
    name: 'idx_rsv_kw_score',
    columns: '(query_keyword, comprehensive_score DESC, bilibili_order ASC)',
  },
  {
    table: 'recommend_search_videos',
    name: 'idx_rsv_kw_view',
    columns: '(query_keyword, view_count DESC, bilibili_order ASC)',
  },
  {
    table: 'recommend_search_videos',
    name: 'idx_rsv_kw_order',
    columns: '(query_keyword, bilibili_order ASC)',
  },
  {
    table: 'comments',
    name: 'idx_comments_bvid_rpid',
    columns: '(bvid, rpid)',
  },
  {
    table: 'danmaku',
    name: 'idx_danmaku_bvid_cid_time',
    columns: '(bvid, cid, time_text)',
  },
  {
    table: 'subtitles',
    name: 'idx_subtitles_bvid_order',
    columns: '(bvid, cid, page, start_time)',
  },
]

/**
 * 幂等创建高频排序和分页所需的复合索引。
 * @param {import('mysql2/promise').Pool} db
 */
async function ensurePerformanceIndexes(db) {
  for (const indexDef of PERFORMANCE_INDEXES) {
    const [existing] = await db.execute(
      `SELECT 1 FROM information_schema.statistics
       WHERE table_schema = DATABASE()
         AND table_name = ?
         AND index_name = ?
       LIMIT 1`,
      [indexDef.table, indexDef.name],
    )
    if (Array.isArray(existing) && existing.length > 0) {
      continue
    }

    try {
      await db.execute(
        `ALTER TABLE ${indexDef.table} ADD INDEX ${indexDef.name} ${indexDef.columns}`,
      )
    } catch (error) {
      // 并发启动时若索引已被另一实例创建，忽略重复键名错误
      if (!error || error.code !== 'ER_DUP_KEYNAME') {
        throw error
      }
    }
  }
}

/**
 * 迁移旧版推荐搜索缓存表：补充评论量并移除已经废弃的旧热度字段。
 * @param {import('mysql2/promise').Pool} db
 */
async function ensureRecommendSearchColumns(db) {
  const [commentColumns] = await db.execute(
    `SELECT 1 FROM information_schema.columns
     WHERE table_schema = DATABASE()
       AND table_name = 'recommend_search_videos'
       AND column_name = 'comment_count'
     LIMIT 1`,
  )
  if (!Array.isArray(commentColumns) || commentColumns.length === 0) {
    try {
      await db.execute(
        `ALTER TABLE recommend_search_videos
         ADD COLUMN comment_count BIGINT DEFAULT 0 AFTER like_count`,
      )
      // 旧缓存没有评论量，清空一次让下次查询重新抓取并生成新评分。
      await db.execute('DELETE FROM recommend_search_videos')
    } catch (error) {
      // 并发启动时若另一实例已经完成迁移，忽略重复列错误。
      if (!error || error.code !== 'ER_DUP_FIELDNAME') {
        throw error
      }
    }
  }

  const [popularityColumns] = await db.execute(
    `SELECT 1 FROM information_schema.columns
     WHERE table_schema = DATABASE()
       AND table_name = 'recommend_search_videos'
       AND column_name = 'popularity'
     LIMIT 1`,
  )
  if (!Array.isArray(popularityColumns) || popularityColumns.length === 0) {
    return
  }

  const [popularityIndexes] = await db.execute(
    `SELECT 1 FROM information_schema.statistics
     WHERE table_schema = DATABASE()
       AND table_name = 'recommend_search_videos'
       AND index_name = 'idx_rsv_kw_popularity'
     LIMIT 1`,
  )
  if (Array.isArray(popularityIndexes) && popularityIndexes.length > 0) {
    await db.execute(
      'ALTER TABLE recommend_search_videos DROP INDEX idx_rsv_kw_popularity',
    )
  }
  await db.execute(
    'ALTER TABLE recommend_search_videos DROP COLUMN popularity',
  )
}

/**
 * 启动时确保系统所需的全部数据表及高频查询索引均已存在。
 */
export async function ensureTables() {
  const db = getPool()
  for (const sql of CREATE_TABLE_STATEMENTS) {
    await db.execute(sql)
  }
  await ensureRecommendSearchColumns(db)
  await ensurePerformanceIndexes(db)
}
