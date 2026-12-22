<script setup>
import { computed, onBeforeUnmount, ref, shallowRef, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { Play, Search, Square } from '@lucide/vue'
import {
  crawlVideoAll,
  getVideoFull,
  runVideoAnalysis,
  stopVideoAnalysis,
  stopVideoCrawl,
} from '@/api'
import BvidLink from '@/components/BvidLink.vue'
import DataTable from '@/components/DataTable.vue'
import PageBackButton from '@/components/PageBackButton.vue'
import {
  ANALYSIS_COLUMNS,
  ANALYSIS_FIELD_LABELS,
} from '@/config/analysisFields'

const route = useRoute()
const router = useRouter()
const searchQuery = ref('')
const analysisData = shallowRef(null)
const loading = ref(false)
const crawling = ref(false)
const analyzing = ref(false)
const error = ref('')
const notice = ref('')

let activeRequest = null
let lastLoadedKey = ''

const isBusy = computed(() => {
  return loading.value || crawling.value || analyzing.value
})

const canStop = computed(() => {
  return crawling.value || analyzing.value
})

const analyzeButtonText = computed(() => {
  if (crawling.value) {
    return '采集中…'
  }
  if (analyzing.value) {
    return '分析中…'
  }
  return '重新分析'
})

const stopButtonText = computed(() => {
  if (crawling.value) {
    return '停止采集'
  }
  return '停止分析'
})

const rows = computed(() => {
  if (!analysisData.value) {
    return []
  }

  const metricRows = []
  for (const [key, value] of Object.entries(analysisData.value)) {
    const label = ANALYSIS_FIELD_LABELS[key] || key
    metricRows.push({
      key,
      field: label,
      value,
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

function getRouteQueryText() {
  if (typeof route.query.query === 'string') {
    return route.query.query.trim()
  }
  return ''
}

function resetAnalysis() {
  if (activeRequest) {
    activeRequest.abort()
    activeRequest = null
  }
  analysisData.value = null
  loading.value = false
  crawling.value = false
  analyzing.value = false
  error.value = ''
  notice.value = ''
}

function isFullContentEmpty(fullResult) {
  if (!fullResult || typeof fullResult !== 'object') {
    return true
  }
  const commentsTotal = Number((fullResult.comments && fullResult.comments.total) || 0)
  const danmakuTotal = Number((fullResult.danmaku && fullResult.danmaku.total) || 0)
  const subtitlesTotal = Number((fullResult.subtitles && fullResult.subtitles.total) || 0)
  return commentsTotal === 0 && danmakuTotal === 0 && subtitlesTotal === 0
}

function hasCompleteAnalysis(analysis) {
  if (!analysis || typeof analysis !== 'object') {
    return false
  }
  const hasCounts =
    Number(analysis.danmaku_count || 0) > 0 ||
    Number(analysis.comment_count || 0) > 0 ||
    Number(analysis.subtitle_count || 0) > 0
  return hasCounts || Boolean(analysis.category_hint)
}

async function crawlAndAnalyze(bvid, request, needCrawl) {
  if (needCrawl) {
    crawling.value = true
    notice.value = '正在采集视频全部原始信息（基础信息、评论、弹幕、字幕）…'
    await crawlVideoAll(bvid, { signal: request.signal })
    if (activeRequest !== request) {
      return
    }
    crawling.value = false
  }

  analyzing.value = true
  notice.value = '正在执行 NLP 分析与综合评分计算…'
  const result = await runVideoAnalysis(bvid, {
    query: getRouteQueryText(),
    signal: request.signal,
  })
  if (activeRequest === request) {
    analysisData.value = result.analysis || null
    notice.value = result.message || '视频分析完成'
  }
}

async function loadAnalysis() {
  if (isBusy.value) {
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
    let fullResult = null
    let needCrawl = false

    try {
      fullResult = await getVideoFull(bvid, {
        query: getRouteQueryText(),
        signal: request.signal,
      })
    } catch (err) {
      if (activeRequest !== request || request.signal.aborted) {
        return
      }
      if (err && err.status === 404) {
        needCrawl = true
      } else {
        throw err
      }
    }

    if (activeRequest !== request) {
      return
    }

    if (!needCrawl && isFullContentEmpty(fullResult)) {
      needCrawl = true
    }

    const needAnalyze =
      needCrawl || !hasCompleteAnalysis(fullResult && fullResult.analysis)

    if (needAnalyze) {
      loading.value = false
      await crawlAndAnalyze(bvid, request, needCrawl)
    } else {
      analysisData.value = fullResult.analysis || null
    }
  } catch (err) {
    if (activeRequest === request && !request.signal.aborted) {
      notice.value = ''
      error.value = err.message || '加载失败，请重试'
    }
  } finally {
    if (activeRequest === request) {
      activeRequest = null
      loading.value = false
      crawling.value = false
      analyzing.value = false
    }
  }
}

async function executeReanalyze() {
  if (isBusy.value) {
    return
  }

  const bvid = searchQuery.value.trim()
  if (!bvid) {
    error.value = '请输入视频 BV 号'
    return
  }

  if (activeRequest) {
    activeRequest.abort()
    activeRequest = null
  }

  const request = new AbortController()
  activeRequest = request
  error.value = ''
  notice.value = ''

  try {
    await crawlAndAnalyze(bvid, request, true)
  } catch (err) {
    if (activeRequest === request && !request.signal.aborted) {
      notice.value = ''
      error.value = err.message || '采集分析失败，请重试'
    }
  } finally {
    if (activeRequest === request) {
      activeRequest = null
      crawling.value = false
      analyzing.value = false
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

async function stopCurrentTask() {
  const bvid = searchQuery.value.trim()
  const wasCrawling = crawling.value
  if (activeRequest) {
    activeRequest.abort()
    activeRequest = null
  }
  loading.value = false
  crawling.value = false
  analyzing.value = false
  error.value = ''
  if (wasCrawling) {
    notice.value = '采集已停止'
  } else {
    notice.value = '分析已停止'
  }
  if (bvid) {
    try {
      if (wasCrawling) {
        await stopVideoCrawl(bvid)
      } else {
        await stopVideoAnalysis(bvid)
      }
    } catch (err) {
      notice.value = err.message || '已停止等待，但后端停止请求失败'
    }
  }
}

watch(
  () => [route.path, route.query.bvid, route.query.query, route.query.source],
  ([path, bvid, query, source]) => {
    if (path !== '/analysis') {
      return
    }
    let normalizedBvid = ''
    if (typeof bvid === 'string') {
      normalizedBvid = bvid.trim()
    }
    if (!normalizedBvid) {
      return
    }

    let normalizedQuery = ''
    if (typeof query === 'string') {
      normalizedQuery = query.trim()
    }
    let normalizedSource = ''
    if (typeof source === 'string') {
      normalizedSource = source.trim()
    }

    const nextKey = `${normalizedBvid}|${normalizedQuery}|${normalizedSource}`
    if (nextKey === lastLoadedKey && (analysisData.value !== null || isBusy.value)) {
      return
    }

    lastLoadedKey = nextKey
    resetAnalysis()
    searchQuery.value = normalizedBvid
    loadAnalysis()
  },
  { immediate: true },
)

onBeforeUnmount(() => {
  if (canStop.value) {
    const bvid = searchQuery.value.trim()
    if (bvid) {
      if (crawling.value) {
        stopVideoCrawl(bvid).catch(() => {})
      } else {
        stopVideoAnalysis(bvid).catch(() => {})
      }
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
      <form class="data-search" role="search" @submit.prevent="loadAnalysis">
        <Search :size="16" aria-hidden="true" />
        <label class="sr-only" for="analysis-bvid">视频 BV 号</label>
        <input
          id="analysis-bvid"
          v-model="searchQuery"
          placeholder="输入 BV 号自动采集并分析"
          :disabled="isBusy"
        />
        <button type="submit" :disabled="isBusy">查询</button>
      </form>
      <button
        type="button"
        class="query-button"
        :disabled="isBusy"
        @click="executeReanalyze"
      >
        <Play :size="14" aria-hidden="true" />
        <span>{{ analyzeButtonText }}</span>
      </button>
      <button
        type="button"
        class="query-button"
        :disabled="isBusy"
        @click="goToVideoQuery"
      >
        查看视频详情
      </button>
      <button
        v-if="canStop"
        type="button"
        class="query-button query-button--danger stop-analysis-button"
        @click="stopCurrentTask"
      >
        <Square :size="14" aria-hidden="true" />
        <span>{{ stopButtonText }}</span>
      </button>
    </div>
    <p v-if="error" class="query-error" role="alert">{{ error }}</p>
    <p v-if="notice" class="query-note" role="status">{{ notice }}</p>
    <DataTable
      :columns="ANALYSIS_COLUMNS"
      :rows="rows"
      :loading="isBusy"
      :show-row-numbers="false"
      :searchable="false"
      fixed-layout
      empty-text="输入 BV 号自动补齐数据并执行分析"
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
