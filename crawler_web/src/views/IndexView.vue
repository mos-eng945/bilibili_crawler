<script setup>
import { storeToRefs } from 'pinia'

import AppHeader from '@/components/layout/AppHeader.vue'
import AppSidebar from '@/components/layout/AppSidebar.vue'
import { useLayoutStore } from '@/stores'

const layoutStore = useLayoutStore()
const { sidebarResizing } = storeToRefs(layoutStore)

// 缓存高频切换的数据与展示视图，返回时免去重复销毁重建与重复请求。
const CACHED_VIEWS = [
  'OverviewView',
  'HotSearchView',
  'VideoQueryView',
  'DataAnalysisView',
  'SearchHistoryView',
  'ProjectIntroView',
]
</script>

<template>
  <div class="index" :class="{ 'is-resizing': sidebarResizing }">
    <AppHeader />
    <div class="layout">
      <AppSidebar />
      <main class="content">
        <RouterView v-slot="{ Component }">
          <KeepAlive :include="CACHED_VIEWS" :max="6">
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
  background:
    radial-gradient(circle at 18% 0%, rgba(251, 114, 153, 0.07), transparent 36%),
    radial-gradient(circle at 92% 12%, rgba(0, 174, 236, 0.06), transparent 34%),
    var(--index-bg);
}

.layout {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  min-height: calc(100vh - 64px);
}

.index.is-resizing {
  cursor: col-resize;
  user-select: none;
}

.content {
  width: 100%;
  max-width: 1280px;
  min-width: 0;
  padding: 32px 40px 64px;
}

@media (max-width: 1024px) {
  .content {
    padding: 28px 28px 48px;
  }
}

@media (max-width: 760px) {
  .layout {
    display: block;
    min-height: calc(100vh - 58px);
  }

  .content {
    padding: 24px 16px 48px;
  }
}

@media (max-width: 480px) {
  .content {
    padding-top: 20px;
  }
}
</style>
