<script setup>
import { computed, onActivated, onBeforeUnmount, onMounted, ref, shallowRef } from 'vue'
import { clearSearchHistory, getSearchHistory } from '@/api'
import { useAuthStore } from '@/stores'
import ConfirmDialog from '@/components/ConfirmDialog.vue'
import DataTable from '@/components/DataTable.vue'
import {
  clearSearchHistoryTimes,
  mergeSearchHistory,
} from '@/utils/searchHistoryTime'

const authStore = useAuthStore()

const columns = [
  { key: 'keyword', label: '查询内容' },
  { key: 'action_label', label: '用户行为' },
  { key: 'created_at', label: '查询时间' },
]

const rows = shallowRef([])
const localVersion = ref(0)
const loading = ref(false)
const clearing = ref(false)
const confirming = ref(false)
const error = ref('')
const clearError = ref('')
const message = ref('')

let loadRequest = null

function cancelLoadRequest() {
  if (loadRequest) {
    loadRequest.abort()
    loadRequest = null
  }
}

async function loadHistory() {
  if (loading.value || clearing.value) {
    return
  }

  cancelLoadRequest()
  const request = new AbortController()
  loadRequest = request
  loading.value = true
  error.value = ''

  try {
    const result = await getSearchHistory(authStore.token, { signal: request.signal })
    if (loadRequest !== request) {
      return
    }

    if (Array.isArray(result.history)) {
      rows.value = result.history
    } else {
      rows.value = []
    }
  } catch (err) {
    if (loadRequest === request && !request.signal.aborted) {
      error.value = err.message || '加载失败，请重试'
    }
  } finally {
    if (loadRequest === request) {
      loadRequest = null
      loading.value = false
    }
  }
}

async function clearHistory() {
  if (loading.value || clearing.value || !confirming.value) {
    return
  }

  clearing.value = true
  clearError.value = ''
  message.value = ''

  try {
    const result = await clearSearchHistory(authStore.token)
    rows.value = []
    confirming.value = false
    message.value = result.message || ''
    clearSearchHistoryTimes(currentUsername.value)
    localVersion.value += 1
  } catch (err) {
    clearError.value = err.message || '清空搜索历史失败'
  } finally {
    clearing.value = false
  }
}

const currentUsername = computed(() => {
  if (authStore.currentUser && authStore.currentUser.username) {
    return authStore.currentUser.username
  }
  return ''
})

const displayRows = computed(() => {
  // 依赖 localVersion 确保本地行为更新或清空后立即刷新列表。
  void localVersion.value
  return mergeSearchHistory(rows.value, currentUsername.value)
})

onMounted(() => {
  loadHistory()
})

// 页面被 KeepAlive 缓存，每次切回“搜索历史”时自动拉取最新记录与用户行为。
onActivated(() => {
  localVersion.value += 1
  loadHistory()
})
onBeforeUnmount(cancelLoadRequest)
</script>

<template>
  <section class="overview" aria-labelledby="history-title">
    <header class="overview-header section-toolbar">
      <h1 id="history-title">搜索历史</h1>
      <div class="row-actions">
        <button class="query-button" type="button" :disabled="loading || clearing" @click="loadHistory">
          刷新
        </button>
        <button
          class="query-button"
          type="button"
          :disabled="loading || clearing || displayRows.length === 0"
          @click="confirming = true"
        >
          清空历史
        </button>
      </div>
    </header>
    <p class="query-note">显示最近 100 条用户查询记录。</p>
    <p v-if="clearError" class="query-error" role="alert">{{ clearError }}</p>
    <p v-if="message" class="query-note" role="status">{{ message }}</p>
    <DataTable :columns="columns" :rows="displayRows" :loading="loading" :error="error" empty-text="暂无搜索历史" />
    <ConfirmDialog
      :open="confirming"
      title="清空搜索历史"
      description="确定清空全部搜索历史？此操作无法撤销。"
      confirm-text="确认清空"
      cancel-text="取消"
      :loading="clearing"
      danger
      @confirm="clearHistory"
      @cancel="confirming = false"
    />
  </section>
</template>
