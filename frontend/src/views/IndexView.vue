<script setup>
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
</script>

<template>
  <div class="index">
    <AppHeader />
    <div class="layout">
      <AppSidebar />
      <main class="content">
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
  flex: 1 1 auto;
  width: 100%;
  max-width: 1800px;
  min-width: 0;
  margin: 0 auto;
  padding: 20px 28px 32px;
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
