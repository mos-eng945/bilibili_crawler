import { watch } from 'vue'
import { createRouter, createWebHistory } from 'vue-router'

import { authenticated } from '@/auth'
import DataAnalysisView from '@/views/DataAnalysisView.vue'
import ExportView from '@/views/ExportView.vue'
import ImportView from '@/views/ImportView.vue'
import IndexView from '@/views/IndexView.vue'
import LoginPageView from '@/views/LoginPageView.vue'
import OverviewView from '@/views/OverviewView.vue'
import VideoQueryView from '@/views/VideoQueryView.vue'
import ProjectIntroView from '@/views/ProjectIntroView.vue'
import RegisterView from '@/views/RegisterView.vue'
import ReportsView from '@/views/ReportsView.vue'
import SearchHistoryView from '@/views/SearchHistoryView.vue'
import SettingsView from '@/views/SettingsView.vue'
import UserView from '@/views/UserView.vue'

const router = createRouter({
  history: createWebHistory(import.meta.env.BASE_URL),
  routes: [
    {
      path: '/',
      component: IndexView,
      // 子路由共用布局和登录检查。
      meta: { requiresAuth: true },
      children: [
        { path: '', redirect: '/overview' },
        { path: 'overview', name: 'overview', component: OverviewView },
        { path: 'video', name: 'video-query', component: VideoQueryView },
        { path: 'project', name: 'project', component: ProjectIntroView },
        { path: 'analysis', name: 'analysis', component: DataAnalysisView },
        { path: 'history', name: 'history', component: SearchHistoryView },
        { path: 'reports', name: 'reports', component: ReportsView },
        { path: 'settings', name: 'settings', component: SettingsView },
        { path: 'user', name: 'user', component: UserView },
        { path: 'import', name: 'import-data', component: ImportView },
        { path: 'export', name: 'export-data', component: ExportView },
      ],
    },
    {
      path: '/login',
      name: 'login',
      component: LoginPageView,
    },
    {
      path: '/register',
      name: 'register',
      component: RegisterView,
    },
    // 未定义的地址统一返回项目介绍页。
    { path: '/:pathMatch(.*)*', redirect: '/project' },
  ],
  // 切换页面时返回顶部。
  scrollBehavior() {
    return { top: 0 }
  },
})

router.beforeEach((to) => {
  // 未登录时保留目标地址，供登录成功后返回。
  if (to.meta.requiresAuth && !authenticated.value) {
    return {
      name: 'login',
      query: { redirect: to.fullPath },
    }
  }
  // 已登录用户访问登录或注册页时，返回项目介绍页。
  const isAuthPage = to.name === 'login' || to.name === 'register'
  if (isAuthPage && authenticated.value) {
    return { name: 'project' }
  }

  return true
})

// 页面已打开时收到 401，返回登录页并保留原页面地址。
watch(authenticated, (isAuthenticated) => {
  const currentRoute = router.currentRoute.value
  if (!isAuthenticated && currentRoute.meta.requiresAuth) {
    router.replace({
      name: 'login',
      query: { redirect: currentRoute.fullPath },
    })
  }
})

export default router
