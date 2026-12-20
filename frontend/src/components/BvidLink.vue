<script setup>
import { computed } from 'vue'

const props = defineProps({
  bvid: {
    type: [String, Number],
    default: '',
  },
})

const normalizedBvid = computed(() => {
  if (props.bvid === null || props.bvid === undefined) {
    return ''
  }
  return String(props.bvid).trim()
})

const videoUrl = computed(() => {
  if (!normalizedBvid.value) {
    return ''
  }
  return `https://www.bilibili.com/video/${encodeURIComponent(normalizedBvid.value)}`
})
</script>

<template>
  <a
    v-if="videoUrl"
    class="bvid-link"
    :href="videoUrl"
    target="_blank"
    rel="noopener noreferrer"
    :title="'在 Bilibili 打开 ' + normalizedBvid"
  >
    {{ normalizedBvid }}
  </a>
  <span v-else>—</span>
</template>

<style scoped>
.bvid-link {
  color: var(--accent-strong, #e14d79);
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-weight: 600;
  text-decoration: none;
  white-space: nowrap;
}

.bvid-link:hover {
  text-decoration: underline;
}
</style>
