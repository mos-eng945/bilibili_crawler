import './assets/main.css'

import { createApp } from 'vue'
import App from './App.vue'
import router from './router'
import { pinia, useAuthStore } from './stores'
import { getProfile } from './api'

async function verifyStoredSession(authStore) {
  const storedToken = authStore.token
  if (!storedToken) {
    return
  }

  try {
    const user = await getProfile(storedToken)
    authStore.updateSessionUser(user, storedToken)
  } catch {
    // 401 已在 API 层清理会话并由路由监听跳转登录页；断网或服务故障时保留登录信息。
  }
}

function startApp() {
  const authStore = useAuthStore(pinia)

  // 立即挂载首屏，避免启动阶段等待用户信息接口造成白屏阻塞。
  createApp(App).use(pinia).use(router).mount('#app')

  // 后台异步校验本地凭证并同步最新用户资料。
  verifyStoredSession(authStore)
}

startApp()
