const TIME_STORAGE_PREFIX = 'crawler-web-search-history-times:'
const ACTION_STORAGE_PREFIX = 'crawler-web-search-history-actions:'
const MAX_RECORDS = 100

function padTwo(value) {
  return String(value).padStart(2, '0')
}

export function formatLocalDateTime(date = new Date()) {
  const year = date.getFullYear()
  const month = padTwo(date.getMonth() + 1)
  const day = padTwo(date.getDate())
  const hours = padTwo(date.getHours())
  const minutes = padTwo(date.getMinutes())
  const seconds = padTwo(date.getSeconds())
  return `${year}-${month}-${day} ${hours}:${minutes}:${seconds}`
}

function normalizeUsername(username) {
  if (typeof username === 'string' && username.trim()) {
    return username.trim()
  }
  return 'guest'
}

function readList(storageKey) {
  if (typeof localStorage === 'undefined') {
    return []
  }

  const raw = localStorage.getItem(storageKey)
  if (!raw) {
    return []
  }

  try {
    const parsed = JSON.parse(raw)
    if (Array.isArray(parsed)) {
      return parsed
    }
    return []
  } catch {
    localStorage.removeItem(storageKey)
    return []
  }
}

function saveList(storageKey, records) {
  if (typeof localStorage === 'undefined') {
    return
  }

  try {
    localStorage.setItem(storageKey, JSON.stringify(records.slice(0, MAX_RECORDS)))
  } catch {
    // 忽略浏览器隐私模式或存储配额异常，避免影响主查询流程。
  }
}

export function isValidBackendTime(value) {
  if (value === null || value === undefined) {
    return false
  }
  const text = String(value).trim()
  if (!text) {
    return false
  }
  const lower = text.toLowerCase()
  if (lower === 'none' || lower === 'null' || lower === 'undefined') {
    return false
  }
  return true
}

// 记录后端“关键词搜索”的本地查询时间，兜底后端未保存 created_at 的情况。
export function recordSearchHistoryTime(username, keyword, categoryId = '') {
  const normalizedKeyword = String(keyword || '').trim()
  if (!normalizedKeyword) {
    return
  }

  const key = `${TIME_STORAGE_PREFIX}${normalizeUsername(username)}`
  const records = readList(key)
  records.unshift({
    keyword: normalizedKeyword,
    categoryId: String(categoryId || '').trim(),
    createdAt: formatLocalDateTime(new Date()),
  })
  saveList(key, records)
}

// 记录前端各入口的用户查询行为（如 UP 主查询、视频查询、数据分析）。
export function recordLocalSearchAction(username, keyword, actionLabel) {
  const normalizedKeyword = String(keyword || '').trim()
  const normalizedAction = String(actionLabel || '').trim()
  if (!normalizedKeyword || !normalizedAction) {
    return
  }

  const key = `${ACTION_STORAGE_PREFIX}${normalizeUsername(username)}`
  const records = readList(key)
  records.unshift({
    keyword: normalizedKeyword,
    action_label: normalizedAction,
    created_at: formatLocalDateTime(new Date()),
  })
  saveList(key, records)
}

export function clearSearchHistoryTimes(username) {
  if (typeof localStorage === 'undefined') {
    return
  }
  const userKey = normalizeUsername(username)
  localStorage.removeItem(`${TIME_STORAGE_PREFIX}${userKey}`)
  localStorage.removeItem(`${ACTION_STORAGE_PREFIX}${userKey}`)
}

// 合并后端“关键词搜索”记录与前端本地记录的其他用户查询行为，按时间倒序排列。
export function mergeSearchHistory(backendRows, username) {
  const userKey = normalizeUsername(username)
  const localTimes = readList(`${TIME_STORAGE_PREFIX}${userKey}`)
  const localActions = readList(`${ACTION_STORAGE_PREFIX}${userKey}`)
  const usedTimeIndices = new Set()
  const combined = []

  for (let index = 0; index < backendRows.length; index += 1) {
    const row = backendRows[index]
    let resolvedTime = ''
    let hasValidTime = false

    if (isValidBackendTime(row.created_at)) {
      resolvedTime = String(row.created_at).trim()
      hasValidTime = true
    } else {
      const rowKeyword = String(row.keyword || '').trim()
      const rowCategoryId = String(row.category_id || '').trim()

      let matchedIndex = -1
      for (let i = 0; i < localTimes.length; i += 1) {
        if (usedTimeIndices.has(i)) {
          continue
        }
        const record = localTimes[i]
        if (record.keyword === rowKeyword && record.categoryId === rowCategoryId) {
          matchedIndex = i
          break
        }
      }

      if (matchedIndex === -1) {
        for (let i = 0; i < localTimes.length; i += 1) {
          if (usedTimeIndices.has(i)) {
            continue
          }
          if (localTimes[i].keyword === rowKeyword) {
            matchedIndex = i
            break
          }
        }
      }

      if (matchedIndex !== -1) {
        usedTimeIndices.add(matchedIndex)
        resolvedTime = localTimes[matchedIndex].createdAt
        hasValidTime = true
      } else {
        resolvedTime = '—'
      }
    }

    combined.push({
      keyword: row.keyword,
      action_label: '关键词搜索',
      created_at: resolvedTime,
      _hasValidTime: hasValidTime,
      _order: index,
    })
  }

  for (let index = 0; index < localActions.length; index += 1) {
    const record = localActions[index]
    const hasValidTime = isValidBackendTime(record.created_at)
    let createdAt = '—'
    if (hasValidTime) {
      createdAt = String(record.created_at).trim()
    }

    combined.push({
      keyword: record.keyword,
      action_label: record.action_label,
      created_at: createdAt,
      _hasValidTime: hasValidTime,
      _order: backendRows.length + index,
    })
  }

  combined.sort((a, b) => {
    if (a._hasValidTime && !b._hasValidTime) {
      return -1
    }
    if (!a._hasValidTime && b._hasValidTime) {
      return 1
    }
    if (a._hasValidTime && b._hasValidTime) {
      if (a.created_at > b.created_at) {
        return -1
      }
      if (a.created_at < b.created_at) {
        return 1
      }
    }
    return a._order - b._order
  })

  const output = []
  const limit = Math.min(combined.length, MAX_RECORDS)
  for (let index = 0; index < limit; index += 1) {
    const item = combined[index]
    output.push({
      keyword: item.keyword,
      action_label: item.action_label,
      created_at: item.created_at,
    })
  }
  return output
}
