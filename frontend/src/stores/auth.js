import { computed, ref } from 'vue'
import { defineStore } from 'pinia'

const TOKEN_KEY = 'crawler-web-token'
const USER_KEY = 'crawler-web-user'

export const ACCOUNT_MAX_LENGTH = 20
export const PASSWORD_MIN_LENGTH = 8
export const PASSWORD_MAX_LENGTH = 64

// 读取缓存用户信息；格式损坏时清理缓存，避免影响页面启动。
function readStoredUser(storage) {
  const storedUser = storage.getItem(USER_KEY)
  if (!storedUser) {
    return null
  }

  try {
    return JSON.parse(storedUser)
  } catch {
    storage.removeItem(USER_KEY)
    return null
  }
}

function readSession() {
  const localToken = localStorage.getItem(TOKEN_KEY)
  if (localToken) {
    return {
      token: localToken,
      user: readStoredUser(localStorage),
    }
  }

  const sessionToken = sessionStorage.getItem(TOKEN_KEY)
  if (sessionToken) {
    return {
      token: sessionToken,
      user: readStoredUser(sessionStorage),
    }
  }

  return {
    token: '',
    user: null,
  }
}

export const useAuthStore = defineStore('auth', () => {
  const initialSession = readSession()

  const token = ref(initialSession.token)
  const currentUser = ref(initialSession.user)
  // 仅表示前端会话状态，实际身份和权限由后端校验。
  const authenticated = computed(() => Boolean(token.value))

  // 记住登录时持久保存，否则只在当前浏览器会话中保存。
  function setSession(tokenValue, remember, user = null) {
    const normalizedToken = String(tokenValue || '').trim()
    if (!normalizedToken) {
      throw new Error('登录响应缺少有效凭证')
    }

    token.value = normalizedToken
    currentUser.value = user

    if (remember) {
      localStorage.setItem(TOKEN_KEY, normalizedToken)
      sessionStorage.removeItem(TOKEN_KEY)
      sessionStorage.removeItem(USER_KEY)

      if (user) {
        localStorage.setItem(USER_KEY, JSON.stringify(user))
      } else {
        localStorage.removeItem(USER_KEY)
      }

      return
    }

    sessionStorage.setItem(TOKEN_KEY, normalizedToken)
    localStorage.removeItem(TOKEN_KEY)
    localStorage.removeItem(USER_KEY)

    if (user) {
      sessionStorage.setItem(USER_KEY, JSON.stringify(user))
    } else {
      sessionStorage.removeItem(USER_KEY)
    }
  }

  // 更新用户资料时保持原来的登录存储方式，并忽略旧会话返回的资料。
  function updateSessionUser(user, requestToken) {
    if (!requestToken || token.value !== requestToken) {
      return
    }

    currentUser.value = user

    if (localStorage.getItem(TOKEN_KEY) === requestToken) {
      localStorage.setItem(USER_KEY, JSON.stringify(user))
    } else if (sessionStorage.getItem(TOKEN_KEY) === requestToken) {
      sessionStorage.setItem(USER_KEY, JSON.stringify(user))
    }
  }

  // 退出时同时清理两种存储中的凭证、用户信息以及页面查询快照。
  function signOut() {
    token.value = ''
    currentUser.value = null
    localStorage.removeItem(TOKEN_KEY)
    localStorage.removeItem(USER_KEY)
    sessionStorage.removeItem(TOKEN_KEY)
    sessionStorage.removeItem(USER_KEY)
    sessionStorage.removeItem('crawler-web-overview-snapshots')
  }

  return {
    token,
    currentUser,
    authenticated,
    setSession,
    updateSessionUser,
    signOut,
  }
})
