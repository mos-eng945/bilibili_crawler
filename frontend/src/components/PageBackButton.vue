<script setup>
import { ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ArrowLeft } from '@lucide/vue'

const props = defineProps({
  label: { type: String, default: '返回上一页' },
})

const route = useRoute()
const router = useRouter()
const canGoBack = ref(false)

function updateCanGoBack() {
  if (typeof window === 'undefined' || !window.history || !window.history.state) {
    canGoBack.value = false
    return
  }

  const backPath = window.history.state.back
  if (typeof backPath !== 'string' || !backPath) {
    canGoBack.value = false
    return
  }

  // 登录或注册页在已登录状态下不可回退，避免点击返回后被路由守卫重定向。
  if (backPath.startsWith('/login') || backPath.startsWith('/register')) {
    canGoBack.value = false
    return
  }

  canGoBack.value = true
}

function handleGoBack() {
  if (!canGoBack.value) {
    return
  }
  router.back()
}

watch(
  () => route.fullPath,
  () => {
    updateCanGoBack()
  },
  { immediate: true },
)
</script>

<template>
  <button
    v-if="canGoBack"
    type="button"
    class="page-back page-back-button"
    :aria-label="props.label"
    @click="handleGoBack"
  >
    <ArrowLeft :size="15" aria-hidden="true" />
    <span>{{ props.label }}</span>
  </button>
</template>

<style scoped>
.page-back-button {
  cursor: pointer;
}

.page-back-button:focus-visible {
  outline: 2px solid var(--overview-accent, #fb7299);
  outline-offset: 2px;
}
</style>
