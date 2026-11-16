import './assets/main.css'

import { createApp } from 'vue'
import App from './App.vue'
import router from './router'
import { currentUser, token } from './auth'
import { getProfile } from './api'

async function startApp() {
  const storedToken = token.value
  if (storedToken) {
    try {
      const user = await getProfile(storedToken)
      if (token.value === storedToken) {
        currentUser.value = user
      }
    } catch {
      // 401 已在 API 层清理会话；断网或服务故障时保留登录信息。
    }
  }

  // 校验完成后再启动路由，避免过期凭证将登录页重定向走。
  createApp(App).use(router).mount('#app')
}

startApp()
