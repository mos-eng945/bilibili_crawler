<script setup>
import { computed } from 'vue'
import { useOverviewStore } from '@/stores'

const props = defineProps({
  mid: {
    type: [String, Number],
    default: '',
  },
})

const overviewStore = useOverviewStore()

const normalizedMid = computed(() => {
  if (props.mid === null || props.mid === undefined) {
    return ''
  }

  const text = String(props.mid).trim()
  if (!/^\d+$/.test(text) || Number(text) <= 0) {
    return ''
  }

  return text
})

const targetRoute = computed(() => {
  if (!normalizedMid.value) {
    return null
  }

  return {
    path: '/overview',
    query: {
      type: 'up',
      mid: normalizedMid.value,
    },
  }
})

// 点击时同步写入概览页状态，确保在 KeepAlive 缓存或首次进入时输入框立即填充 MID。
function handleClick() {
  if (!normalizedMid.value) {
    return
  }

  overviewStore.selectCategory('up')
  overviewStore.upMidQuery = normalizedMid.value
}
</script>

<template>
  <RouterLink
    v-if="targetRoute"
    class="mid-link"
    :to="targetRoute"
    :title="'跳转到 UP 主搜索并填充 ' + normalizedMid"
    @click="handleClick"
  >
    {{ normalizedMid }}
  </RouterLink>
  <span v-else>—</span>
</template>

<style scoped>
.mid-link {
  color: var(--accent-strong, #e14d79);
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-weight: 600;
  text-decoration: none;
  white-space: nowrap;
}

.mid-link:hover {
  text-decoration: underline;
}
</style>
