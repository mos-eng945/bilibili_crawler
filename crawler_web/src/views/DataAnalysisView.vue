<script setup>
import { computed, onBeforeUnmount, ref, shallowRef, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { Search } from '@lucide/vue'
import { getVideoAnalysis } from '@/api'
import { useAuthStore } from '@/stores'
import { recordLocalSearchAction } from '@/utils/searchHistoryTime'
import BvidLink from '@/components/BvidLink.vue'
import DataTable from '@/components/DataTable.vue'
import {
  ANALYSIS_COLUMNS,
  ANALYSIS_FIELD_LABELS,
  ANALYSIS_KEYWORD_COLUMNS,
} from '@/config/analysisFields'

const route = useRoute()
const router = useRouter()
const authStore = useAuthStore()
const searchQuery = ref('')
const analysisData = shallowRef(null)
const loading = ref(false)
const error = ref('')

let activeRequest = null

const rows = computed(() => {
  if (!analysisData.value) {
    return []
  }

  const metricRows = []
  for (const [key, value] of Object.entries(analysisData.value)) {
    if (key === 'keywords') {
      continue
    }
    const label = ANALYSIS_FIELD_LABELS[key] || key
    let displayValue = value
    metricRows.push({
      key,
      field: label,
      value: displayValue,
    })
  }
  return metricRows
})

const keywords = computed(() => {
  if (!analysisData.value || !Array.isArray(analysisData.value.keywords)) {
    return []
  }
  return analysisData.value.keywords
})

function formatMetricValue(value) {
  if (value === null || value === undefined || value === '') {
    return '—'
  }
  if (Array.isArray(value)) {
    return value.join('、')
  }
  if (typeof value === 'object') {
    return JSON.stringify(value)
  }
  return String(value)
}

function resetAnalysis() {
  if (activeRequest) {
    activeRequest.abort()
    activeRequest = null
  }
  analysisData.value = null
  loading.value = false
  error.value = ''
}

async function loadAnalysis() {
  if (loading.value) {
    return
  }

  resetAnalysis()

  const bvid = searchQuery.value.trim()
  if (!bvid) {
    error.value = '请输入视频 BV 号'
    return
  }

  let currentUsername = ''
  if (authStore.currentUser && authStore.currentUser.username) {
    currentUsername = authStore.currentUser.username
  }
  recordLocalSearchAction(currentUsername, bvid, '数据分析')

  const request = new AbortController()
  activeRequest = request
  loading.value = true

  try {
    const result = await getVideoAnalysis(bvid, { signal: request.signal })
    if (activeRequest === request) {
      analysisData.value = result
    }
  } catch (err) {
    if (activeRequest === request && !request.signal.aborted) {
      error.value = err.message || '加载失败，请重试'
    }
  } finally {
    if (activeRequest === request) {
      activeRequest = null
      loading.value = false
    }
  }
}

function goToVideoQuery() {
  const bvid = searchQuery.value.trim()
  if (!bvid) {
    error.value = '请输入视频 BV 号'
    return
  }

  error.value = ''
  router.push({ path: '/video', query: { bvid } })
}

watch(() => route.query.bvid, (bvid) => {
  resetAnalysis()
  searchQuery.value = ''
  if (typeof bvid === 'string' && bvid.trim()) {
    searchQuery.value = bvid.trim()
    loadAnalysis()
  }
}, { immediate: true })

onBeforeUnmount(resetAnalysis)
</script>

<template>
  <section class="overview" aria-labelledby="analysis-title">
    <header class="overview-header">
      <h1 id="analysis-title">数据分析</h1>
    </header>
    <form class="data-search" role="search" @submit.prevent="goToVideoQuery">
      <Search :size="16" aria-hidden="true" />
      <label class="sr-only" for="analysis-bvid">视频 BV 号</label>
      <input
        id="analysis-bvid"
        v-model="searchQuery"
        placeholder="输入 BV 号查询分析结果"
        :disabled="loading"
      />
      <button type="submit" :disabled="loading">查询</button>
    </form>
    <p v-if="error" class="query-error" role="alert">{{ error }}</p>
    <DataTable
      :columns="ANALYSIS_COLUMNS"
      :rows="rows"
      :loading="loading"
      :show-row-numbers="false"
      fixed-layout
      empty-text="输入 BV 号查询已收录的分析结果"
    >
      <template #cell-value="{ row, value }">
        <BvidLink v-if="row.key === 'bvid'" :bvid="value" />
        <template v-else>{{ formatMetricValue(value) }}</template>
      </template>
    </DataTable>
    <section v-if="analysisData" class="query-panel" aria-labelledby="keywords-title">
      <h2 id="keywords-title">关键词</h2>
      <DataTable :columns="ANALYSIS_KEYWORD_COLUMNS" :rows="keywords" empty-text="暂无关键词" />
    </section>
  </section>
</template>
