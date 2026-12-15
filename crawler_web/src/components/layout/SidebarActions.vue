<script setup>
import { Download, Upload } from '@lucide/vue'
import { prefetchRoute } from '@/router'

defineProps({
  iconOnly: {
    type: Boolean,
    default: false,
  },
})
</script>

<template>
  <div
    class="data-actions"
    :class="{ 'is-icon-only': iconOnly }"
    aria-label="数据操作"
  >
    <RouterLink
      class="action-button action-button--primary"
      to="/import"
      title="导入数据"
      @pointerenter="prefetchRoute('/import')"
      @focus="prefetchRoute('/import')"
    >
      <Upload :size="16" aria-hidden="true" />
      <span>导入数据</span>
    </RouterLink>
    <RouterLink
      class="action-button action-button--secondary"
      to="/export"
      title="导出结果"
      @pointerenter="prefetchRoute('/export')"
      @focus="prefetchRoute('/export')"
    >
      <Download :size="16" aria-hidden="true" />
      <span>导出结果</span>
    </RouterLink>
  </div>
</template>

<style scoped>
.data-actions {
  display: grid;
  gap: 8px;
  margin-top: auto;
  padding-top: 18px;
  border-top: 1px solid var(--index-border);
}

.action-button {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  height: 40px;
  padding: 0 15px;
  font-size: 13px;
  font-weight: 600;
  text-decoration: none;
  white-space: nowrap;
  border-radius: 10px;
  cursor: pointer;
  transition: transform 0.16s ease, background-color 0.16s ease, border-color 0.16s ease, box-shadow 0.16s ease;
}

.action-button--primary {
  color: #ffffff;
  background: var(--accent-gradient);
  border: 1px solid transparent;
  box-shadow: var(--shadow-accent);
}

.action-button--primary:hover {
  transform: translateY(-1px);
  box-shadow: 0 8px 20px -4px rgba(225, 77, 121, 0.5);
}

.action-button--secondary {
  color: var(--index-text);
  background: var(--index-surface);
  border: 1px solid var(--index-border-strong);
}

.action-button--secondary:hover {
  background: var(--index-surface-hover);
  border-color: var(--border-hover);
}

.data-actions.is-icon-only {
  justify-items: center;
  padding-top: 14px;
}

.data-actions.is-icon-only .action-button {
  width: 42px;
  padding: 0;
}

.data-actions.is-icon-only .action-button span {
  display: none;
}

@media (max-width: 760px) {
  .data-actions,
  .data-actions.is-icon-only {
    display: flex;
    flex: none;
    gap: 6px;
    margin-top: 0;
    margin-left: 8px;
    padding-top: 0;
    padding-left: 8px;
    border-top: 0;
    border-left: 1px solid var(--index-border);
  }

  .data-actions.is-icon-only .action-button {
    width: 40px;
    padding: 0;
  }
}

@media (max-width: 480px) {
  .action-button {
    padding: 0 12px;
  }
}
</style>
