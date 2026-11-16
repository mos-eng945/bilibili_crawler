<script setup>
import { ref } from 'vue'

import AppHeader from '@/components/layout/AppHeader.vue'
import AppSidebar from '@/components/layout/AppSidebar.vue'

const resizing = ref(false)

function handleResizeStateChange(value) {
  resizing.value = value
}
</script>

<template>
  <div class="index" :class="{ 'is-resizing': resizing }">
    <AppHeader />
    <div class="layout">
      <AppSidebar @resize-state-change="handleResizeStateChange" />
      <main class="content">
        <RouterView />
      </main>
    </div>
  </div>
</template>

<style scoped>
.index {
  --index-bg: #f4f5f7;
  --index-panel: #ffffff;
  --index-surface: #ffffff;
  --index-surface-hover: #f1f2f4;
  --index-border: #e3e5e9;
  --index-border-strong: #ccd1d8;
  --index-text: #1b1d22;
  --index-muted: #626771;
  --index-faint: #949aa3;
  --index-accent: #fb7299;
  --index-accent-strong: #e75a84;
  --index-accent-soft: #fdeef4;

  min-height: 100%;
  color: var(--index-text);
  background: var(--index-bg);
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
  max-width: 1240px;
  min-width: 0;
  padding: 58px 48px 64px;
}

@media (max-width: 1024px) {
  .content {
    padding: 46px 34px 64px;
  }
}

@media (max-width: 760px) {
  .layout {
    display: block;
    min-height: calc(100vh - 58px);
  }

  .content {
    padding: 34px 18px 64px;
  }
}

@media (max-width: 480px) {
  .content {
    padding-top: 28px;
  }
}
</style>
