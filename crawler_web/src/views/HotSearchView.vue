<script setup>
import { onBeforeUnmount, onMounted, ref, shallowRef } from 'vue'
import { useRouter } from 'vue-router'
import { getHotSearch } from '@/api'
import DataTable from '@/components/DataTable.vue'
import { useOverviewStore } from '@/stores'

const columns = [
  { key: 'rank', label: '排名' },
  { key: 'show_name', label: '热搜词' },
  { key: 'heat_score', label: '热度' },
  { key: 'actions', label: '操作' },
]

const router = useRouter()
const overviewStore = useOverviewStore()

const rows = shallowRef([])
const loading = ref(false)
const error = ref('')

let loadRequest = null

function cancelLoadRequest() {
  if (loadRequest) {
    loadRequest.abort()
    loadRequest = null
  }
}

function normalizeHotItems(result) {
  let rawList = []
  if (Array.isArray(result.items)) {
    rawList = result.items
  } else if (Array.isArray(result.list)) {
    rawList = result.list
  }

  const normalized = []
  for (let index = 0; index < rawList.length; index += 1) {
    const item = rawList[index] || {}
    let rankValue = index + 1
    if (typeof item.rank === 'number') {
      rankValue = item.rank
    } else if (typeof item.pos === 'number') {
      rankValue = item.pos
    }

    let label = ''
    if (item.show_name) {
      label = item.show_name
    } else if (item.keyword) {
      label = item.keyword
    }

    let heatText = '—'
    if (typeof item.heat_score === 'number' && Number.isFinite(item.heat_score)) {
      heatText = item.heat_score.toLocaleString('zh-CN')
    } else if (item.heat_score) {
      heatText = String(item.heat_score)
    }

    normalized.push({
      rank: rankValue,
      keyword: item.keyword || label,
      show_name: label || '—',
      heat_score: heatText,
      uri: item.uri || '',
    })
  }

  return normalized
}

async function loadHotSearch() {
  if (loading.value) {
    return
  }

  cancelLoadRequest()
  const request = new AbortController()
  loadRequest = request
  loading.value = true
  error.value = ''

  try {
    const result = await getHotSearch({ limit: 30 }, { signal: request.signal })
    if (loadRequest !== request) {
      return
    }

    rows.value = normalizeHotItems(result)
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

function searchByHotWord(keyword) {
  if (!keyword) {
    return
  }

  overviewStore.selectCategory('search')
  overviewStore.searchQuery = keyword
  router.push({ path: '/overview', query: { type: 'search' } })
}

onMounted(loadHotSearch)
onBeforeUnmount(cancelLoadRequest)
</script>

<template>
  <section class="overview" aria-labelledby="hot-search-title">
    <header class="overview-header section-toolbar">
      <h1 id="hot-search-title">热搜榜单</h1>
      <div class="row-actions">
        <button class="query-button" type="button" :disabled="loading" @click="loadHotSearch">
          刷新
        </button>
      </div>
    </header>

    <p v-if="error" class="query-error" role="alert">
      {{ error }}
      <button class="query-button" type="button" :disabled="loading" @click="loadHotSearch">
        重试
      </button>
    </p>

    <DataTable :columns="columns" :rows="rows" :loading="loading" empty-text="暂无热搜数据">
      <template #cell-actions="{ row }">
        <div class="row-actions">
          <button
            class="query-button"
            type="button"
            :disabled="!row.keyword"
            @click="searchByHotWord(row.keyword)"
          >
            查推荐
          </button>
          <a
            v-if="row.uri"
            class="query-link"
            :href="row.uri"
            target="_blank"
            rel="noopener noreferrer"
          >
            原链接
          </a>
        </div>
      </template>
    </DataTable>
  </section>
</template>
