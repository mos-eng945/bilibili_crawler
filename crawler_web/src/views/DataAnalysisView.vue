<script setup>
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import { Search } from '@lucide/vue'
import { getVideoAnalysis } from '@/api'
import DataTable from '@/components/DataTable.vue'

const FIELD_LABELS = {
  bvid: 'BV 号',
  popularity: '基础热度',
  sentiment: '弹幕情感评分',
  comment_quality: '评论质量评分',
  danmaku_count: '弹幕数',
  comment_count: '评论数',
  subtitle_count: '字幕分段数',
  category_hint: '分类提示',
}

const columns = [
  { key: 'field', label: '指标', width: '160px' },
  { key: 'value', label: '内容' },
]

const keywordColumns = [
  { key: 'word', label: '关键词' },
  { key: 'weight', label: '权重' },
]

const route = useRoute()
const searchQuery = ref('')
const analysisData = ref(null)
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
    const label = FIELD_LABELS[key] || key
    metricRows.push({
      field: label,
      value,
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

function resetAnalysis() {
  if (activeRequest) {
    activeRequest.abort()
    activeRequest = null
  }
  analysisData.value = null
  loading.value = false
  error.value = ''
}

async function searchAnalysis() {
  if (loading.value) {
    return
  }

  resetAnalysis()

  const bvid = searchQuery.value.trim()
  if (!bvid) {
    error.value = '请输入视频 BV 号'
    return
  }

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

watch(() => route.query.bvid, (bvid) => {
  resetAnalysis()
  searchQuery.value = ''
  if (typeof bvid === 'string' && bvid.trim()) {
    searchQuery.value = bvid.trim()
    searchAnalysis()
  }
}, { immediate: true })

onBeforeUnmount(resetAnalysis)
</script>

<template>
  <section class="overview" aria-labelledby="analysis-title">
    <header class="overview-header">
      <h1 id="analysis-title">数据分析</h1>
    </header>
    <form class="data-search" role="search" @submit.prevent="searchAnalysis">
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
      :columns="columns"
      :rows="rows"
      :loading="loading"
      :show-row-numbers="false"
      fixed-layout
      empty-text="输入 BV 号查询已收录的分析结果"
    />
    <section v-if="analysisData" class="query-panel" aria-labelledby="keywords-title">
      <h2 id="keywords-title">关键词</h2>
      <DataTable :columns="keywordColumns" :rows="keywords" empty-text="暂无关键词" />
    </section>
  </section>
</template>

<style scoped src="@/assets/data-query.css"></style>
