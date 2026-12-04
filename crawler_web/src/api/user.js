import {
  encodeBvid,
  normalizeBvid,
  requestApi,
  requireToken,
  submitMutation,
} from './client'

export async function getProfile(token, options = {}) {
  return requestApi('/api/user/profile', {
    token: requireToken(token),
    signal: options.signal,
  })
}

// payload 当前只支持 { avatar }，不修改本地缓存，交由调用页面处理结果。
export async function updateProfile(token, payload) {
  return submitMutation('/api/user/profile', {
    method: 'PUT',
    token: requireToken(token),
    body: payload,
  })
}

export async function getFavorites(token, options = {}) {
  return requestApi('/api/user/favorites', {
    token: requireToken(token),
    signal: options.signal,
  })
}

export async function addFavorite(token, bvid) {
  return submitMutation('/api/user/favorites', {
    method: 'POST',
    token: requireToken(token),
    body: { bvid: normalizeBvid(bvid) },
  })
}

export async function removeFavorite(token, bvid) {
  const videoId = encodeBvid(bvid)
  return submitMutation(`/api/user/favorites/${videoId}`, {
    method: 'DELETE',
    token: requireToken(token),
  })
}

export async function getSearchHistory(token, options = {}) {
  return requestApi('/api/user/search_history', {
    token: requireToken(token),
    signal: options.signal,
  })
}

export async function clearSearchHistory(token) {
  return submitMutation('/api/user/search_history', {
    method: 'DELETE',
    token: requireToken(token),
  })
}
