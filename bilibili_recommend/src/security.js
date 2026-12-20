/**
 * 密码哈希（Argon2）与 JWT（HS256）工具。
 * 与原 Python argon2-cffi 和 PyJWT 格式完全兼容。
 */

import argon2 from 'argon2'
import jwt from 'jsonwebtoken'
import { AUTH_CONFIG } from './config.js'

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
