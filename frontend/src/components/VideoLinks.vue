<script setup>
import { computed } from 'vue'

const props = defineProps({
  bvid: { type: String, required: true },
  analysisQuery: { type: String, default: '' },
})

const analysisLocation = computed(() => {
  const query = {
    bvid: props.bvid,
    source: 'full',
  }
  if (props.analysisQuery) {
    query.query = props.analysisQuery
  }
  return { path: '/analysis', query }
})
</script>

<template>
  <span class="video-links">
    <RouterLink :to="{ path: '/video', query: { bvid } }">详情</RouterLink>
    <RouterLink :to="analysisLocation">分析</RouterLink>
  </span>
</template>

<style scoped>
.video-links {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  white-space: nowrap;
}

a {
  display: inline-flex;
  align-items: center;
  height: 28px;
  padding: 0 11px;
  color: var(--accent-strong);
  font-size: 12px;
  font-weight: 600;
  text-decoration: none;
  background: var(--accent-soft);
  border: 1px solid var(--accent-border);
  border-radius: 7px;
  transition: transform 0.14s ease, background-color 0.14s ease, border-color 0.14s ease;
}

a:hover {
  transform: translateY(-1px);
  background: #ffe0ec;
  border-color: #f9b0c7;
}

/* “分析”链接使用天空青色，与“详情”形成直观区分 */
a:last-child {
  color: var(--cyan-strong);
  background: var(--cyan-soft);
  border-color: var(--cyan-border);
}

a:last-child:hover {
  background: #ddf3ff;
  border-color: #7dd3fc;
}
</style>
