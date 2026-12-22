import {
  buildQuery,
  requestApi,
  requireToken,
  submitMutation,
} from './client'

function encodeTaskId(id) {
  if (id === undefined || id === null || String(id).trim() === '') {
    throw new Error('缺少任务 ID')
  }

  return encodeURIComponent(String(id).trim())
}

export async function getTasks(token, options = {}) {
  const query = buildQuery({
    bvid: options.bvid,
    status: options.status,
    limit: options.limit,
  })

  return requestApi(`/api/tasks${query}`, {
    token: requireToken(token),
    signal: options.signal,
  })
}

export async function getTask(id, token, options = {}) {
  return requestApi(`/api/tasks/${encodeTaskId(id)}`, {
    token: requireToken(token),
    signal: options.signal,
  })
}

export async function clearTasks(token) {
  return submitMutation('/api/tasks', {
    method: 'DELETE',
    token: requireToken(token),
  })
}

export async function retryTask(id, token) {
  return submitMutation(`/api/tasks/${encodeTaskId(id)}/retry`, {
    method: 'POST',
    token: requireToken(token),
  })
}
