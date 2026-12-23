import {
  buildQuery,
  requestApi,
  requireToken,
  submitMutation,
} from './client'

function encodeCookieId(id) {
  if (id === undefined || id === null || String(id).trim() === '') {
    throw new Error('缺少 Cookie ID')
  }

  return encodeURIComponent(String(id).trim())
}

export async function getBilibiliCookies(token, options = {}) {
  let isActiveQuery = ''
  if (typeof options.isActive === 'boolean') {
    isActiveQuery = String(options.isActive)
  }

  const query = buildQuery({
    is_active: isActiveQuery,
  })

  return requestApi(`/api/bilibili/cookies${query}`, {
    token: requireToken(token),
    signal: options.signal,
  })
}

export async function getBilibiliCookie(id, token, options = {}) {
  return requestApi(`/api/bilibili/cookies/${encodeCookieId(id)}`, {
    token: requireToken(token),
    signal: options.signal,
  })
}

export async function updateBilibiliCookie(id, token, payload) {
  return submitMutation(`/api/bilibili/cookies/${encodeCookieId(id)}`, {
    method: 'PUT',
    token: requireToken(token),
    body: payload,
  })
}

export async function deleteBilibiliCookie(id, token) {
  return submitMutation(`/api/bilibili/cookies/${encodeCookieId(id)}`, {
    method: 'DELETE',
    token: requireToken(token),
  })
}

export async function browserLoginBilibiliCookie(token, payload = {}) {
  return submitMutation('/api/bilibili/cookies/browser-login', {
    method: 'POST',
    token: requireToken(token),
    body: payload,
  })
}

export async function generateBilibiliQrLogin(token) {
  return submitMutation('/api/bilibili/cookies/qr/generate', {
    method: 'POST',
    token: requireToken(token),
    body: {},
  })
}

export async function pollBilibiliQrLogin(token, payload) {
  return submitMutation('/api/bilibili/cookies/qr/poll', {
    method: 'POST',
    token: requireToken(token),
    body: payload,
  })
}
