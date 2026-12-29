<script setup>
import { onBeforeUnmount, ref } from 'vue'
import { useRouter } from 'vue-router'
import { LoaderCircle } from '@lucide/vue'
import AppHeader from '@/components/layout/AppHeader.vue'
import AppSidebar from '@/components/layout/AppSidebar.vue'

// 缓存高频切换的业务视图，切换页面再返回时保留已有数据与筛选状态，免去重复销毁重建。
const CACHED_VIEWS = [
  'OverviewView',
  'VideoQueryView',
  'DataAnalysisView',
  'TasksView',
  'SettingsView',
  'UserView',
  'ProjectIntroView',
]

const router = useRouter()
const routeSwitching = ref(false)
let switchShowTimer = null

function clearSwitchTimer() {
  if (switchShowTimer !== null) {
    window.clearTimeout(switchShowTimer)
    switchShowTimer = null
  }
}

const removeBeforeEach = router.beforeEach((to, from) => {
  if (to.path !== from.path) {
    clearSwitchTimer()
    // 延迟 80ms 再显示转圈，命中缓存的瞬时切换不闪烁，加载较慢时立刻给出反馈。
    switchShowTimer = window.setTimeout(() => {
      switchShowTimer = null
      routeSwitching.value = true
    }, 80)
  }
  return true
})

const removeAfterEach = router.afterEach(() => {
  clearSwitchTimer()
  routeSwitching.value = false
})

const removeOnError = router.onError(() => {
  clearSwitchTimer()
  routeSwitching.value = false
})

onBeforeUnmount(() => {
  clearSwitchTimer()
  removeBeforeEach()
  removeAfterEach()
  removeOnError()
})
</script>

<template>
  <div class="index">
    <AppHeader />
    <div class="layout">
      <AppSidebar />
      <main class="content" :aria-busy="routeSwitching">
        <div v-if="routeSwitching" class="route-loading-overlay" role="status" aria-live="polite">
          <div class="route-loading-pill">
            <LoaderCircle class="route-loading-spinner" :size="18" aria-hidden="true" />
            <span>正在切换页面…</span>
          </div>
        </div>
        <RouterView v-slot="{ Component }">
          <KeepAlive :include="CACHED_VIEWS" :max="10">
            <component :is="Component" />
          </KeepAlive>
        </RouterView>
      </main>
    </div>
  </div>
</template>

<style scoped>
.index {
  --index-bg: var(--bg, #f5f7fc);
  --index-panel: var(--surface, #ffffff);
  --index-surface: var(--surface, #ffffff);
  --index-surface-hover: var(--surface-hover, #f1f5fb);
  --index-border: var(--border, rgba(15, 23, 42, 0.08));
  --index-border-strong: var(--border-strong, rgba(15, 23, 42, 0.14));
  --index-text: var(--text-strong, #0f172a);
  --index-muted: var(--text-muted, #64748b);
  --index-faint: var(--text-faint, #94a3b8);
  --index-accent: var(--accent, #fb7299);
  --index-accent-strong: var(--accent-strong, #e14d79);
  --index-accent-soft: var(--accent-soft, #fff1f5);

  min-height: 100%;
  color: var(--index-text);
  background: var(--index-bg);
}

.layout {
  display: flex;
  min-height: calc(100vh - 64px);
}

.content {
  position: relative;
  flex: 1 1 auto;
  width: 100%;
  max-width: 1800px;
  min-width: 0;
  margin: 0 auto;
  padding: 20px 28px 32px;
}

.route-loading-overlay {
  position: fixed;
  inset: 0;
  z-index: 60;
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgba(245, 247, 252, 0.55);
  backdrop-filter: blur(2px);
  pointer-events: none;
}

.route-loading-pill {
  display: inline-flex;
  align-items: center;
  gap: 10px;
  padding: 10px 18px;
  color: var(--index-accent-strong);
  font-size: 14px;
  font-weight: 600;
  background: var(--index-panel);
  border: 1px solid #fecdd9;
  border-radius: 999px;
  box-shadow: 0 8px 24px rgba(15, 23, 42, 0.12);
}

.route-loading-spinner {
  flex: none;
  animation: route-spin 0.85s linear infinite;
}

@keyframes route-spin {
  from {
    transform: rotate(0deg);
  }
  to {
    transform: rotate(360deg);
  }
}

@media (max-width: 1024px) {
  .content {
    padding: 24px 24px 48px;
  }
}

@media (max-width: 760px) {
  .layout {
    flex-direction: column;
    min-height: calc(100vh - 58px);
    min-height: calc(100dvh - 58px);
  }

  .content {
    padding: 18px 16px 40px;
  }
}

@media (max-width: 480px) {
  .content {
    padding: 14px 12px 32px;
  }
}
</style>
