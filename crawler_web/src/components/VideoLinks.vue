<script setup>
defineProps({
  bvid: { type: String, required: true },
})
</script>

<template>
  <span class="video-links">
    <RouterLink :to="{ path: '/video', query: { bvid } }">详情</RouterLink>
    <RouterLink :to="{ path: '/analysis', query: { bvid } }">分析</RouterLink>
  </span>
</template>

<style scoped>
.video-links {
  display: inline-flex;
  gap: 12px;
  white-space: nowrap;
}

a {
  color: var(--accent-strong);
  text-decoration: none;
}

a:hover {
  text-decoration: underline;
}
</style>
