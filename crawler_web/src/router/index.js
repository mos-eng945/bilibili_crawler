import { watch } from 'vue'
import { storeToRefs } from 'pinia'
import { createRouter, createWebHistory } from 'vue-router'

import { pinia, useAuthStore } from '@/stores'

// 路由组件按需懒加载，减小首屏 JS 体积；同时复用加载函数供导航预取。
const loadIndexView = () => import('@/views/IndexView.vue')
const loadOverviewView = () => import('@/views/OverviewView.vue')
const loadHotSearchView = () => import('@/views/HotSearchView.vue')
const loadVideoQueryView = () => import('@/views/VideoQueryView.vue')
const loadProjectIntroView = () => import('@/views/ProjectIntroView.vue')
const loadDataAnalysisView = () => import('@/views/DataAnalysisView.vue')
const loadSearchHistoryView = () => import('@/views/SearchHistoryView.vue')
const loadReportsView = () => import('@/views/ReportsView.vue')
const loadSettingsView = () => import('@/views/SettingsView.vue')
const loadUserView = () => import('@/views/UserView.vue')
const loadImportView = () => import('@/views/ImportView.vue')
const loadExportView = () => import('@/views/ExportView.vue')
const loadLoginPageView = () => import('@/views/LoginPageView.vue')
const loadRegisterView = () => import('@/views/RegisterView.vue')

const prefetchedPaths = new Set()

const ROUTE_LOADERS = new Map([
  ['/overview', loadOverviewView],
  ['/hot-search', loadHotSearchView],
  ['/video', loadVideoQueryView],
  ['/project', loadProjectIntroView],
  ['/analysis', loadDataAnalysisView],
  ['/history', loadSearchHistoryView],
  ['/reports', loadReportsView],
  ['/settings', loadSettingsView],
  ['/user', loadUserView],
  ['/import', loadImportView],
  ['/export', loadExportView],
])

// 鼠标悬停或键盘聚焦导航项时预取对应路由模块，降低点击后的切换等待时间。
export function prefetchRoute(target) {
  let path = ''
  if (typeof target === 'string') {
    path = target
  } else if (target && typeof target.path === 'string') {
    path = target.path
  }

  if (!path || prefetchedPaths.has(path)) {
    return
  }

  const loader = ROUTE_LOADERS.get(path)
  if (!loader) {
    return
  }

  prefetchedPaths.add(path)
  loader().catch(() => {
    // 预取失败时允许后续重试。
    prefetchedPaths.delete(path)
  })
}

const router = createRouter({
  history: createWebHistory(import.meta.env.BASE_URL),
  routes: [
    {
      path: '/',
      component: loadIndexView,
      // 子路由共用布局和登录检查。
      meta: { requiresAuth: true },
      children: [
        { path: '', redirect: '/overview' },
        { path: 'overview', name: 'overview', component: loadOverviewView },
        { path: 'hot-search', name: 'hot-search', component: loadHotSearchView },
        { path: 'video', name: 'video-query', component: loadVideoQueryView },
        { path: 'project', name: 'project', component: loadProjectIntroView },
        { path: 'analysis', name: 'analysis', component: loadDataAnalysisView },
        { path: 'history', name: 'history', component: loadSearchHistoryView },
        { path: 'reports', name: 'reports', component: loadReportsView },
        { path: 'settings', name: 'settings', component: loadSettingsView },
        { path: 'user', name: 'user', component: loadUserView },
        { path: 'import', name: 'import-data', component: loadImportView },
        { path: 'export', name: 'export-data', component: loadExportView },
      ],
    },
    {
      path: '/login',
      name: 'login',
      component: loadLoginPageView,
    },
    {
      path: '/register',
      name: 'register',
      component: loadRegisterView,
    },
    // 未定义的地址统一返回项目介绍页。
    { path: '/:pathMatch(.*)*', redirect: '/project' },
  ],
  // 切换页面时返回顶部。
  scrollBehavior() {
    return { top: 0 }
  },
})

const authStore = useAuthStore(pinia)
const { authenticated } = storeToRefs(authStore)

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
