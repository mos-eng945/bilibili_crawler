<script setup>
import { computed, onBeforeUnmount, ref, shallowRef, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { Search, Square } from '@lucide/vue'
import { getVideoAnalysis, getVideoFull, stopVideoAnalysis } from '@/api'
import { useAuthStore } from '@/stores'
import { recordLocalSearchAction } from '@/utils/searchHistoryTime'
import BvidLink from '@/components/BvidLink.vue'
import DataTable from '@/components/DataTable.vue'
import PageBackButton from '@/components/PageBackButton.vue'
import {
  ANALYSIS_COLUMNS,
  ANALYSIS_FIELD_LABELS,
} from '@/config/analysisFields'

const route = useRoute()
const router = useRouter()
const authStore = useAuthStore()
const searchQuery = ref('')
const analysisData = shallowRef(null)
const loading = ref(false)
const error = ref('')
const notice = ref('')

let activeRequest = null
const usesFullAnalysis = computed(() => {
  return route.query.source === 'full' || route.query.source === 'recommend'
})

const rows = computed(() => {
  if (!analysisData.value) {
    return []
  }

  const metricRows = []
  for (const [key, value] of Object.entries(analysisData.value)) {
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
  notice.value = ''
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
    let result = null
    if (usesFullAnalysis.value) {
      let query = ''
      if (typeof route.query.query === 'string') {
        query = route.query.query.trim()
      }
      const fullResult = await getVideoFull(bvid, {
        query,
        signal: request.signal,
      })
      result = fullResult.analysis || null
    } else {
      result = await getVideoAnalysis(bvid, { signal: request.signal })
    }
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

async function stopAnalysis() {
  const bvid = searchQuery.value.trim()
  if (activeRequest) {
    activeRequest.abort()
    activeRequest = null
  }
  loading.value = false
  error.value = ''
  notice.value = '分析已停止'
  if (usesFullAnalysis.value && bvid) {
    try {
      await stopVideoAnalysis(bvid)
    } catch (err) {
      notice.value = err.message || '已停止等待，但后端停止请求失败'
    }
  }
}

watch(
  () => [route.query.bvid, route.query.query, route.query.source],
  ([bvid]) => {
    if (route.path !== '/analysis') {
      return
    }
    resetAnalysis()
    searchQuery.value = ''
    if (typeof bvid === 'string' && bvid.trim()) {
      searchQuery.value = bvid.trim()
      loadAnalysis()
    }
  },
  { immediate: true },
)

onBeforeUnmount(() => {
  if (loading.value && usesFullAnalysis.value) {
    const bvid = searchQuery.value.trim()
    if (bvid) {
      stopVideoAnalysis(bvid).catch(() => {})
    }
  }
  resetAnalysis()
})
</script>

<template>
  <section class="overview" aria-labelledby="analysis-title">
    <header class="overview-header section-toolbar">
      <h1 id="analysis-title">数据分析</h1>
      <PageBackButton />
    </header>
    <div class="analysis-search-row">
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
      <button
        v-if="loading && usesFullAnalysis"
        type="button"
        class="query-button query-button--danger stop-analysis-button"
        @click="stopAnalysis"
      >
        <Square :size="14" aria-hidden="true" />
        <span>停止分析</span>
      </button>
    </div>
    <p v-if="error" class="query-error" role="alert">{{ error }}</p>
    <p v-if="notice" class="query-note" role="status">{{ notice }}</p>
    <DataTable
      :columns="ANALYSIS_COLUMNS"
      :rows="rows"
      :loading="loading"
      :show-row-numbers="false"
      :searchable="false"
      fixed-layout
      empty-text="输入 BV 号查询已收录的分析结果"
    >
      <template #cell-value="{ row, value }">
        <BvidLink v-if="row.key === 'bvid'" :bvid="value" />
        <template v-else>{{ formatMetricValue(value) }}</template>
      </template>
    </DataTable>
  </section>
</template>

<style scoped>
.analysis-search-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
}

.stop-analysis-button {
  gap: 6px;
  color: #b91c1c;
  background: #fef2f2;
  border-color: #fecaca;
}

.stop-analysis-button:hover {
  background: #fee2e2;
  border-color: #fca5a5;
}
</style>
