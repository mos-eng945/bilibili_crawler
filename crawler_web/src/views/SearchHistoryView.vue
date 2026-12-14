<script setup>
import { computed, onBeforeUnmount, onMounted, ref, shallowRef } from 'vue'
import { clearSearchHistory, getSearchHistory } from '@/api'
import { useAuthStore, useOverviewStore } from '@/stores'
import DataTable from '@/components/DataTable.vue'

const authStore = useAuthStore()
const overviewStore = useOverviewStore()

const columns = [
  { key: 'keyword', label: '关键词' },
  { key: 'category_name', label: '学习方向' },
  { key: 'created_at', label: '查询时间' },
]

const rows = shallowRef([])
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
  } catch (err) {
    clearError.value = err.message || '清空搜索历史失败'
  } finally {
    clearing.value = false
  }
}

const categoryNameMap = computed(() => {
  const map = new Map()
  for (const category of overviewStore.learningCategories) {
    if (category && category.id) {
      map.set(category.id, category.name || category.id)
    }
  }
  return map
})

const displayRows = computed(() => {
  const formatted = []
  for (const row of rows.value) {
    let categoryName = '—'
    if (row.category_id) {
      if (categoryNameMap.value.has(row.category_id)) {
        categoryName = categoryNameMap.value.get(row.category_id)
      } else {
        categoryName = row.category_id
      }
    }

    formatted.push({
      ...row,
      category_name: categoryName,
    })
  }
  return formatted
})

onMounted(() => {
  overviewStore.loadCategories()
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
          :disabled="loading || clearing || rows.length === 0"
          @click="confirming = true"
        >
          清空历史
        </button>
      </div>
    </header>
    <p class="query-note">显示最近 100 条推荐查询记录。</p>
    <section v-if="confirming" class="query-panel" aria-label="确认清空搜索历史">
      <p>确定清空全部搜索历史？此操作无法撤销。</p>
      <div class="row-actions">
        <button class="query-button" type="button" :disabled="clearing" @click="clearHistory">
          确认清空
        </button>
        <button class="query-button" type="button" :disabled="clearing" @click="confirming = false">
          取消
        </button>
      </div>
    </section>
    <p v-if="clearError" class="query-error" role="alert">{{ clearError }}</p>
    <p v-if="message" class="query-note" role="status">{{ message }}</p>
    <DataTable :columns="columns" :rows="displayRows" :loading="loading" :error="error" empty-text="暂无搜索历史" />
  </section>
</template>
