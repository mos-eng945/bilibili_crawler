/**
 * 密码哈希（Argon2）与 JWT（HS256）工具。
 * 与原 Python argon2-cffi 和 PyJWT 格式完全兼容。
 */

import crypto from 'node:crypto'
import argon2 from 'argon2'
import jwt from 'jsonwebtoken'
import { AUTH_CONFIG } from './config.js'

const COOKIE_ENC_PREFIX = 'enc:v1:'
const COOKIE_ENC_ALGO = 'aes-256-gcm'
const COOKIE_ENC_SALT = 'bilibili-cookie-enc-v1'
let cachedCookieKeySource = null
let cachedCookieKeyBuffer = null

/**
 * 派生 32 字节 AES-256-GCM 密钥。
 * 优先使用环境变量 COOKIE_ENCRYPTION_KEY，未配置时回退到 AUTH_CONFIG.secretKey。
 * @returns {Buffer}
 */
function getCookieEncryptionKey() {
  let rawSecret = AUTH_CONFIG.secretKey
  if (typeof process.env.COOKIE_ENCRYPTION_KEY === 'string' && process.env.COOKIE_ENCRYPTION_KEY.trim()) {
    rawSecret = process.env.COOKIE_ENCRYPTION_KEY.trim()
  }

  if (cachedCookieKeyBuffer && cachedCookieKeySource === rawSecret) {
    return cachedCookieKeyBuffer
  }

  cachedCookieKeySource = rawSecret
  cachedCookieKeyBuffer = crypto.scryptSync(rawSecret, COOKIE_ENC_SALT, 32)
  return cachedCookieKeyBuffer
}

/**
 * 判断存储值是否已经是密文格式。
 * @param {unknown} value
 * @returns {boolean}
 */
export function isEncryptedCookieValue(value) {
  return typeof value === 'string' && value.startsWith(COOKIE_ENC_PREFIX)
}

/**
 * 使用 AES-256-GCM 加密 Bilibili Cookie 原文。
 * 输出格式：enc:v1:<iv_base64>:<authTag_base64>:<ciphertext_base64>
 * @param {string} plainText
 * @returns {string}
 */
export function encryptCookieValue(plainText) {
  const key = getCookieEncryptionKey()
  const iv = crypto.randomBytes(12)
  const cipher = crypto.createCipheriv(COOKIE_ENC_ALGO, key, iv)
  const encrypted = Buffer.concat([
    cipher.update(String(plainText), 'utf8'),
    cipher.final(),
  ])
  const authTag = cipher.getAuthTag()

  return `${COOKIE_ENC_PREFIX}${iv.toString('base64')}:${authTag.toString('base64')}:${encrypted.toString('base64')}`
}

/**
 * 解密数据库中的 Bilibili Cookie 字段；若为历史未加密明文则原样返回以兼容平滑迁移。
 * @param {string} storedValue
 * @returns {string}
 */
export function decryptCookieValue(storedValue) {
  if (typeof storedValue !== 'string' || !storedValue) {
    return ''
  }

  if (!isEncryptedCookieValue(storedValue)) {
    return storedValue
  }

  const payload = storedValue.slice(COOKIE_ENC_PREFIX.length)
  const parts = payload.split(':')
  if (parts.length !== 3) {
    throw new Error('Invalid encrypted cookie format')
  }

  const iv = Buffer.from(parts[0], 'base64')
  const authTag = Buffer.from(parts[1], 'base64')
  const ciphertext = Buffer.from(parts[2], 'base64')
  const key = getCookieEncryptionKey()

  const decipher = crypto.createDecipheriv(COOKIE_ENC_ALGO, key, iv)
  decipher.setAuthTag(authTag)
  const decrypted = Buffer.concat([
    decipher.update(ciphertext),
    decipher.final(),
  ])
  return decrypted.toString('utf8')
}

/**
 * 使用 Argon2id 对明文密码进行哈希。
 * @param {string} password
 * @returns {Promise<string>}
 */
export async function hashPassword(password) {
  return argon2.hash(password, { type: argon2.argon2id })
}

/**
 * 校验明文密码与 Argon2 哈希是否匹配。
 * @param {string} password
 * @param {string} passwordHash
 * @returns {Promise<boolean>}
 */
export async function verifyPassword(password, passwordHash) {
  if (!passwordHash || typeof passwordHash !== 'string') {
    return false
  }

  try {
    return await argon2.verify(passwordHash, password)
  } catch {
    return false
  }
}

/**
 * 为指定用户名签发 HS256 JWT。
 * @param {string} username
 * @returns {string}
 */
export function createAccessToken(username) {
  const expireSeconds = AUTH_CONFIG.expireDays * 24 * 60 * 60
  return jwt.sign({ sub: username }, AUTH_CONFIG.secretKey, {
    algorithm: AUTH_CONFIG.algorithm,
    expiresIn: expireSeconds,
  })
}

/**
 * 解析并校验 HS256 JWT。
 * @param {string} token
 * @returns {Record<string, any>}
 */
export function decodeAccessToken(token) {
  const decoded = jwt.verify(token, AUTH_CONFIG.secretKey, {
    algorithms: [AUTH_CONFIG.algorithm],
  })

  if (!decoded || typeof decoded !== 'object') {
    throw new Error('Invalid token payload')
  }

  return decoded
}

/**
 * 根据连续登录失败次数计算账号锁定秒数。
 * 连续失败少于 5 次不锁定；从第 5 次起按 30s 指数退避，上限 1800s。
 * @param {number} failCount
 * @returns {number}
 */
export function calculateLockSeconds(failCount) {
  if (failCount < 5) {
    return 0
  }

  const exponent = Math.floor((failCount - 5) / 2)
  const duration = 30 * Math.pow(2, exponent)
  if (duration > 1800) {
    return 1800
  }

  return duration
}
