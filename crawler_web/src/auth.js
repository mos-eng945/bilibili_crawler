import { storeToRefs } from 'pinia'
import {
  ACCOUNT_MAX_LENGTH,
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
  pinia,
  useAuthStore,
} from '@/stores'

// 保留原导出接口，底层统一委托给 Pinia auth store。
const authStore = useAuthStore(pinia)
const { token, currentUser, authenticated } = storeToRefs(authStore)

export {
  ACCOUNT_MAX_LENGTH,
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
  authenticated,
  currentUser,
  token,
}

export function setSession(tokenValue, remember, user = null) {
  return authStore.setSession(tokenValue, remember, user)
}

export function updateSessionUser(user, requestToken) {
  return authStore.updateSessionUser(user, requestToken)
}

export function signOut() {
  return authStore.signOut()
}
