import { ref } from 'vue'

const TOKEN_KEY = 'crawler-web-token'
const USER_KEY = 'crawler-web-user'

export const ACCOUNT_MAX_LENGTH = 20
export const PASSWORD_MIN_LENGTH = 8
export const PASSWORD_MAX_LENGTH = 64

/**
 * 获得token
 */
function readStoredUser(storage) {
  const storedUser = storage.getItem(USER_KEY)
  if (!storedUser) return null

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

const initialSession = readSession()

export const token = ref(initialSession.token)
export const currentUser = ref(initialSession.user)
/**是否已认证 */
export const authenticated = ref(Boolean(token.value))

/** 
 * 设置会话,remember为true时,token存储在localStorage,否则存储在sessionStorage
 */
export function setSession(tokenValue, remember, user = null) {
  const normalizedToken = String(tokenValue || '').trim()
  if (!normalizedToken) {
    throw new Error('登录响应缺少有效凭证')
  }

  token.value = normalizedToken
  currentUser.value = user
  authenticated.value = true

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




/**登出将auth状态重置,并清除存储的token */
export function signOut() {
  token.value = ''
  currentUser.value = null
  authenticated.value = false
  localStorage.removeItem(TOKEN_KEY)
  localStorage.removeItem(USER_KEY)
  sessionStorage.removeItem(TOKEN_KEY)
  sessionStorage.removeItem(USER_KEY)
}

