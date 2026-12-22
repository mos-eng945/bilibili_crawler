/**
 * 请求参数校验模块。
 * 保持与原 Pydantic schemas 相同的校验规则与中文提示信息。
 */

import { HttpError } from './errors.js'

const USERNAME_PATTERN = /^[A-Za-z][A-Za-z0-9_]{2,19}$/
const BVID_PATTERN = /^BV[0-9A-Za-z]{10}$/
const ALLOWED_RECOMMEND_SORTS = new Set(['score', 'relevance', 'view', 'time'])
const ALLOWED_DANMAKU_SORTS = new Set(['time', 'weight'])

/**
 * 校验用户名格式：3 到 20 位，以字母开头，仅允许字母、数字和下划线。
 * @param {unknown} value
 * @returns {string}
 */
export function validateUsername(value) {
  if (typeof value !== 'string' || !USERNAME_PATTERN.test(value)) {
    throw new HttpError(
      422,
      '用户名必须为 3 到 20 位，以字母开头，只能包含字母、数字和下划线',
    )
  }

  return value
}

/**
 * 校验密码长度和字符组成：8 到 64 位，且必须同时包含字母和数字。
 * @param {unknown} value
 * @returns {string}
 */
export function validatePassword(value) {
  if (typeof value !== 'string' || value.length < 8 || value.length > 64) {
    throw new HttpError(422, '密码长度必须为 8 到 64 位')
  }

  if (!/[A-Za-z]/.test(value) || !/\d/.test(value)) {
    throw new HttpError(422, '密码必须同时包含字母和数字')
  }

  return value
}

/**
 * 校验注册请求体。
 * @param {unknown} body
 * @returns {{ username: string, password: string, confirm_password: string }}
 */
export function validateRegisterPayload(body) {
  if (!body || typeof body !== 'object') {
    throw new HttpError(422, '请求体不能为空')
  }

  const username = validateUsername(body.username)
  const password = validatePassword(body.password)
  const confirmPassword = body.confirm_password

  if (typeof confirmPassword !== 'string' || confirmPassword !== password) {
    throw new HttpError(422, '两次输入的密码不一致')
  }

  return {
    username,
    password,
    confirm_password: confirmPassword,
  }
}

/**
 * 校验登录请求体。
 * @param {unknown} body
 * @returns {{ username: string, password: string }}
 */
export function validateLoginPayload(body) {
  if (!body || typeof body !== 'object') {
    throw new HttpError(422, '请求体不能为空')
  }

  if (typeof body.username !== 'string' || typeof body.password !== 'string') {
    throw new HttpError(422, '用户名和密码格式不正确')
  }

  return {
    username: body.username,
    password: body.password,
  }
}

/**
 * 校验用户资料更新请求体。
 * @param {unknown} body
 * @returns {{ avatar: string }}
 */
export function validateProfileUpdatePayload(body) {
  if (!body || typeof body !== 'object') {
    throw new HttpError(422, '请求体不能为空')
  }

  if (
    typeof body.avatar !== 'string' ||
    body.avatar.length < 1 ||
    body.avatar.length > 512
  ) {
    throw new HttpError(422, '头像地址长度必须为 1 到 512 个字符')
  }

  return { avatar: body.avatar }
}

/**
 * 校验并返回标准化后的视频 BV 号。
 * @param {unknown} value
 * @returns {string}
 */
export function validateBvid(value) {
  let normalized = ''
  if (typeof value === 'string') {
    normalized = value.trim()
  }

  if (!BVID_PATTERN.test(normalized)) {
    throw new HttpError(400, 'BV 号格式错误')
  }

  return normalized
}

/**
 * 解析并校验整数查询参数。
 * @param {unknown} rawValue
 * @param {number} defaultValue
 * @param {number} min
 * @param {number | null} max
 * @param {string} fieldName
 * @returns {number}
 */
export function parseIntQuery(rawValue, defaultValue, min, max, fieldName) {
  if (rawValue === undefined || rawValue === null || rawValue === '') {
    return defaultValue
  }

  const parsed = Number(rawValue)
  if (!Number.isInteger(parsed)) {
    throw new HttpError(422, `${fieldName} 必须是整数`)
  }

  if (parsed < min) {
    throw new HttpError(422, `${fieldName} 不能小于 ${min}`)
  }

  if (max !== null && parsed > max) {
    throw new HttpError(422, `${fieldName} 不能大于 ${max}`)
  }

  return parsed
}

/**
 * 解析并校验可选非负整数参数。
 * @param {unknown} rawValue
 * @param {string} fieldName
 * @returns {number | null}
 */
export function parseOptionalNonNegativeInt(rawValue, fieldName) {
  if (rawValue === undefined || rawValue === null || rawValue === '') {
    return null
  }

  const parsed = Number(rawValue)
  if (!Number.isInteger(parsed) || parsed < 0) {
    throw new HttpError(422, `${fieldName} 必须是非负整数`)
  }

  return parsed
}

/**
 * 校验弹幕排序方式。
 * @param {unknown} rawValue
 * @returns {'time' | 'weight'}
 */
export function parseDanmakuSortBy(rawValue) {
  if (rawValue === undefined || rawValue === null || rawValue === '') {
    return 'time'
  }

  if (typeof rawValue !== 'string' || !ALLOWED_DANMAKU_SORTS.has(rawValue)) {
    throw new HttpError(422, 'sort_by 只支持 time 或 weight')
  }

  return rawValue
}

/**
 * 校验推荐接口请求体。
 * @param {unknown} body
 * @param {Record<string, number>} defaultWeights
 */
export function validateRecommendPayload(body, defaultWeights) {
  if (!body || typeof body !== 'object') {
    throw new HttpError(422, '请求体不能为空')
  }

  if (
    typeof body.query !== 'string' ||
    body.query.length < 1 ||
    body.query.length > 200
  ) {
    throw new HttpError(422, 'query 长度必须为 1 到 200 个字符')
  }

  let categoryId = null
  if (body.category_id !== undefined && body.category_id !== null && body.category_id !== '') {
    if (typeof body.category_id !== 'string') {
      throw new HttpError(422, 'category_id 必须是字符串')
    }
    categoryId = body.category_id
  }

  const limit = parseIntQuery(body.limit, 20, 1, 50, 'limit')
  const page = parseIntQuery(body.page, 1, 1, null, 'page')

  let rawWeights = {}
  if (body.weights && typeof body.weights === 'object') {
    rawWeights = body.weights
  }
  const weights = {
    semantic_similarity: parseWeight(
      rawWeights.semantic_similarity,
      defaultWeights.semantic_similarity,
      'semantic_similarity',
    ),
    popularity: parseWeight(
      rawWeights.popularity,
      defaultWeights.popularity,
      'popularity',
    ),
    sentiment: parseWeight(
      rawWeights.sentiment,
      defaultWeights.sentiment,
      'sentiment',
    ),
    comment_quality: parseWeight(
      rawWeights.comment_quality,
      defaultWeights.comment_quality,
      'comment_quality',
    ),
  }

  let rawFilters = {}
  if (body.filters && typeof body.filters === 'object') {
    rawFilters = body.filters
  }
  const durationMin = parseOptionalNonNegativeInt(rawFilters.duration_min, 'duration_min')
  const durationMax = parseOptionalNonNegativeInt(rawFilters.duration_max, 'duration_max')

  let sortBy = 'score'
  if (rawFilters.sort_by !== undefined && rawFilters.sort_by !== null && rawFilters.sort_by !== '') {
    if (typeof rawFilters.sort_by !== 'string' || !ALLOWED_RECOMMEND_SORTS.has(rawFilters.sort_by)) {
      throw new HttpError(422, 'sort_by 只支持 score、relevance、view 或 time')
    }
    sortBy = rawFilters.sort_by
  }

  return {
    query: body.query,
    category_id: categoryId,
    limit,
    page,
    weights,
    filters: {
      duration_min: durationMin,
      duration_max: durationMax,
      sort_by: sortBy,
    },
  }
}

/**
 * 校验单个权重值，范围 [0, 1]。
 * @param {unknown} rawValue
 * @param {number} defaultValue
 * @param {string} fieldName
 * @returns {number}
 */
function parseWeight(rawValue, defaultValue, fieldName) {
  if (rawValue === undefined || rawValue === null) {
    return defaultValue
  }

  const parsed = Number(rawValue)
  if (Number.isNaN(parsed) || parsed < 0 || parsed > 1) {
    throw new HttpError(422, `${fieldName} 必须是 0 到 1 之间的数字`)
  }

  return parsed
}

/**
 * 校验并解析正整数路径 ID。
 * @param {unknown} rawValue
 * @param {string} [fieldName]
 * @returns {bigint}
 */
export function parsePositiveBigIntId(rawValue, fieldName = 'id') {
  if (typeof rawValue !== 'string' && typeof rawValue !== 'number') {
    throw new HttpError(422, `${fieldName} 必须是正整数`)
  }

  const text = String(rawValue).trim()
  if (!/^[1-9]\d*$/.test(text)) {
    throw new HttpError(422, `${fieldName} 必须是正整数`)
  }

  return BigInt(text)
}

/**
 * 校验 Bilibili Cookie 新增请求体。
 * @param {unknown} body
 * @returns {{ name: string, cookie_value: string, remark: string, is_active: boolean }}
 */
export function validateCookieCreatePayload(body) {
  if (!body || typeof body !== 'object') {
    throw new HttpError(422, '请求体不能为空')
  }

  if (typeof body.name !== 'string') {
    throw new HttpError(422, 'Cookie 名称不能为空')
  }
  const name = body.name.trim()
  if (name.length < 1 || name.length > 64) {
    throw new HttpError(422, 'Cookie 名称长度必须为 1 到 64 个字符')
  }

  if (typeof body.cookie_value !== 'string') {
    throw new HttpError(422, 'Cookie 内容不能为空')
  }
  const cookieValue = body.cookie_value.trim()
  if (cookieValue.length < 1 || cookieValue.length > 16384) {
    throw new HttpError(422, 'Cookie 内容长度必须为 1 到 16384 个字符')
  }

  let remark = ''
  if (body.remark !== undefined && body.remark !== null) {
    if (typeof body.remark !== 'string') {
      throw new HttpError(422, '备注必须是字符串')
    }
    remark = body.remark.trim()
    if (remark.length > 255) {
      throw new HttpError(422, '备注长度不能超过 255 个字符')
    }
  }

  let isActive = true
  if (body.is_active !== undefined) {
    if (typeof body.is_active !== 'boolean') {
      throw new HttpError(422, 'is_active 必须是布尔值')
    }
    isActive = body.is_active
  }

  return {
    name,
    cookie_value: cookieValue,
    remark,
    is_active: isActive,
  }
}

/**
 * 校验 Bilibili Cookie 更新请求体（所有字段均可选，但至少提供一项）。
 * @param {unknown} body
 * @returns {Record<string, unknown>}
 */
export function validateCookieUpdatePayload(body) {
  if (!body || typeof body !== 'object') {
    throw new HttpError(422, '请求体不能为空')
  }

  const updateData = {}

  if (body.name !== undefined) {
    if (typeof body.name !== 'string') {
      throw new HttpError(422, 'Cookie 名称必须是字符串')
    }
    const name = body.name.trim()
    if (name.length < 1 || name.length > 64) {
      throw new HttpError(422, 'Cookie 名称长度必须为 1 到 64 个字符')
    }
    updateData.name = name
  }

  if (body.cookie_value !== undefined) {
    if (typeof body.cookie_value !== 'string') {
      throw new HttpError(422, 'Cookie 内容必须是字符串')
    }
    const cookieValue = body.cookie_value.trim()
    if (cookieValue.length < 1 || cookieValue.length > 16384) {
      throw new HttpError(422, 'Cookie 内容长度必须为 1 到 16384 个字符')
    }
    updateData.cookie_value = cookieValue
  }

  if (body.remark !== undefined) {
    if (typeof body.remark !== 'string') {
      throw new HttpError(422, '备注必须是字符串')
    }
    const remark = body.remark.trim()
    if (remark.length > 255) {
      throw new HttpError(422, '备注长度不能超过 255 个字符')
    }
    updateData.remark = remark
  }

  if (body.is_active !== undefined) {
    if (typeof body.is_active !== 'boolean') {
      throw new HttpError(422, 'is_active 必须是布尔值')
    }
    updateData.is_active = body.is_active
  }

  if (Object.keys(updateData).length === 0) {
    throw new HttpError(422, '请至少提供一个需要更新的字段')
  }

  return updateData
}
