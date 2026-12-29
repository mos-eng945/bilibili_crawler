<script setup>
import { computed, onActivated, onMounted, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import { storeToRefs } from 'pinia'
import BvidLink from '@/components/BvidLink.vue'
import DataTable from '@/components/DataTable.vue'
import OverviewToolbar from '@/components/OverviewToolbar.vue'
import PageBackButton from '@/components/PageBackButton.vue'
import UpProfileCard from '@/components/UpProfileCard.vue'
import VideoLinks from '@/components/VideoLinks.vue'
import { useOverviewVideos } from '@/composables/useOverviewVideos'
import { VIDEO_LIST_COLUMNS } from '@/config/videoListColumns'
import { useOverviewStore } from '@/stores'

const VALID_CATEGORIES = new Set(['all', 'search', 'up'])

const route = useRoute()
const allTableKeyword = ref('')
const overviewStore = useOverviewStore()
const {
  selectedCategory,
  searchQuery,
  upMidQuery,
  categoryId,
  sortBy,
  durationPreset,
  learningCategories,
  categoriesLoading,
  categoryError,
} = storeToRefs(overviewStore)

const {
  rows,
  hasResult,
  totalCount,
  hasMore,
  upInfo,
  loading,
  loadingMore,
  error,
  saveCategorySnapshot,
  restoreCategorySnapshot,
  clearCategorySnapshot,
  resetVideoResult,
  searchVideos,
  loadNextPage,
  appliedFilters,
} = useOverviewVideos()

const pageTitle = computed(() => {
  if (selectedCategory.value === 'search') {
    return '推荐'
  }
  if (selectedCategory.value === 'up') {
    return 'UP 主'
  }
  return '全部'
})

const searchPlaceholder = computed(() => {
  if (selectedCategory.value === 'up') {
    return '输入 UP 主 MID'
  }
  return '输入学习关键词获取推荐'
})

const recommendationAnalysisQuery = computed(() => {
  if (selectedCategory.value !== 'search') {
    return ''
  }
  if (
    appliedFilters.value
    && appliedFilters.value.type === 'search'
    && typeof appliedFilters.value.text === 'string'
  ) {
    return appliedFilters.value.text
  }
  return searchQuery.value.trim()
})

// “关键词搜索”和“UP 主”各自维护独立输入值，切换标签时互不干扰。
const activeSearchInput = computed({
  get() {
    if (selectedCategory.value === 'up') {
      return upMidQuery.value
    }
    return searchQuery.value
  },
  set(value) {
    if (selectedCategory.value === 'up') {
      upMidQuery.value = value
      return
    }
    searchQuery.value = value
  },
})

// 各列表接口返回字段不同，只保留当前类型实际提供的列。
const columns = computed(() => {
  const visibleColumns = []

  for (const column of VIDEO_LIST_COLUMNS) {
    if (selectedCategory.value === 'search' && column.key === 'view_count') {
      continue
    }
    if (selectedCategory.value === 'up' && column.key === 'up_name') {
      continue
    }
    if (selectedCategory.value === 'search' && column.key === 'score') {
      visibleColumns.push({ ...column, label: '热度' })
      continue
    }
    visibleColumns.push(column)
  }

  return visibleColumns
})

const showEmptyFallback = computed(() => {
  if (selectedCategory.value !== 'search') {
    return false
  }
  if (!hasResult.value || loading.value || error.value) {
    return false
  }
  return rows.value.length === 0
})

let lastQuerySignature = ''

function buildQuerySignature() {
  let tableKeyword = ''
  if (selectedCategory.value === 'all') {
    tableKeyword = allTableKeyword.value.trim()
  }
  return JSON.stringify([
    selectedCategory.value,
    activeSearchInput.value.trim(),
    tableKeyword,
    categoryId.value,
    sortBy.value,
    durationPreset.value,
  ])
}

function handleSearch(options = {}) {
  lastQuerySignature = buildQuerySignature()
  let keyword = ''
  if (selectedCategory.value === 'all') {
    keyword = allTableKeyword.value.trim()
  }
  return searchVideos({
    type: selectedCategory.value,
    text: activeSearchInput.value.trim(),
    keyword,
    categoryId: categoryId.value,
    sortBy: sortBy.value,
    durationPreset: durationPreset.value,
    learningCategories: learningCategories.value,
    force: Boolean(options.force),
  }, searchPlaceholder.value)
}

function handleAllTableSearch(nextKeyword) {
  allTableKeyword.value = nextKeyword
  if (selectedCategory.value !== 'all') {
    return
  }
  handleSearch()
}

const activeTableSearchKeyword = computed(() => {
  if (selectedCategory.value === 'all') {
    return allTableKeyword.value
  }
  return ''
})

function handleSubmitSearch() {
  return handleSearch({ force: false })
}

function hasActiveTaskForCategory(category) {
  if (!appliedFilters.value || appliedFilters.value.type !== category) {
    return false
  }
  return loading.value || hasResult.value
}

function handleFilterChange() {
  if (selectedCategory.value === 'all') {
    handleSearch()
    return
  }

  if (hasActiveTaskForCategory(selectedCategory.value) && activeSearchInput.value.trim()) {
    handleSearch()
  }
}

function handleSearchInAllDirections() {
  categoryId.value = 'other'
  if (searchQuery.value.trim()) {
    handleSearch()
  }
}

function handleResetDuration() {
  durationPreset.value = 'all'
  if (searchQuery.value.trim()) {
    handleSearch()
  }
}

const loadedStatusText = computed(() => {
  if (typeof totalCount.value === 'number' && Number.isFinite(totalCount.value)) {
    return `已加载 ${rows.value.length} / ${totalCount.value} 条`
  }
  return `已加载 ${rows.value.length} 条`
})

function handleReachBottom() {
  if (loading.value || loadingMore.value || !hasMore.value || error.value) {
    return
  }
  loadNextPage()
}

function retryLoadCategories() {
  return overviewStore.loadCategories({ force: true })
}

function parseRouteMid(rawMid) {
  let candidate = rawMid
  if (Array.isArray(candidate)) {
    candidate = candidate[0]
  }
  if (candidate === null || candidate === undefined) {
    return ''
  }

  const trimmed = String(candidate).trim()
  if (!/^\d+$/.test(trimmed) || Number(trimmed) <= 0) {
    return ''
  }

  return trimmed
}

function syncToolbarWithRestoredFilters(category) {
  const restored = appliedFilters.value
  if (!restored || restored.type !== category) {
    return
  }

  if (category === 'search') {
    if (typeof restored.text === 'string' && restored.text) {
      searchQuery.value = restored.text
    }
    if (typeof restored.categoryId === 'string') {
      categoryId.value = restored.categoryId
    }
    if (typeof restored.sortBy === 'string' && restored.sortBy) {
      sortBy.value = restored.sortBy
    }
    if (typeof restored.durationPreset === 'string' && restored.durationPreset) {
      durationPreset.value = restored.durationPreset
    }
    return
  }

  if (category === 'up' && typeof restored.text === 'string' && restored.text) {
    upMidQuery.value = restored.text
  }
}

function syncRouteQuery() {
  if (route.path !== '/overview') {
    return
  }

  const nextMid = parseRouteMid(route.query.mid)
  let nextCategory = ''
  if (nextMid) {
    nextCategory = 'up'
  } else if (typeof route.query.type === 'string' && VALID_CATEGORIES.has(route.query.type)) {
    nextCategory = route.query.type
  }

  const previousCategory = selectedCategory.value
  if (nextCategory && previousCategory !== nextCategory) {
    saveCategorySnapshot(previousCategory)
    overviewStore.selectCategory(nextCategory)
    const restored = restoreCategorySnapshot(nextCategory)
    if (restored) {
      syncToolbarWithRestoredFilters(nextCategory)
      lastQuerySignature = buildQuerySignature()
    }
  }

  if (nextMid && upMidQuery.value !== nextMid) {
    upMidQuery.value = nextMid
  }

  // “全部”页默认展示数据库列表，首次进入或条件变化时加载；已有缓存直接复用。
  if (selectedCategory.value === 'all') {
    const nextSignature = buildQuerySignature()
    if (hasActiveTaskForCategory('all') && nextSignature === lastQuerySignature) {
      return
    }
    resetVideoResult()
    handleSearch()
    return
  }

  // “推荐”与“UP 主”切换回来时保留各自上次查询结果；仅当路由传入新 MID 时清空旧 UP 主结果。
  if (hasActiveTaskForCategory(selectedCategory.value)) {
    if (
      selectedCategory.value === 'up'
      && nextMid
      && appliedFilters.value
      && appliedFilters.value.text !== nextMid
    ) {
      clearCategorySnapshot('up')
      resetVideoResult()
      lastQuerySignature = ''
    }
    return
  }

  // 目标标签尚无缓存结果时清空旧标签显示，等待用户手动点击查询。
  if (hasResult.value || loading.value || error.value) {
    resetVideoResult()
    lastQuerySignature = ''
  }
}

watch(
  () => route.fullPath,
  () => {
    syncRouteQuery()
  },
)

onMounted(() => {
  overviewStore.loadCategories()

  const initialMid = parseRouteMid(route.query.mid)
  if (initialMid) {
    overviewStore.selectCategory('up')
    upMidQuery.value = initialMid
  } else if (typeof route.query.type === 'string' && VALID_CATEGORIES.has(route.query.type)) {
    overviewStore.selectCategory(route.query.type)
  } else if (!VALID_CATEGORIES.has(selectedCategory.value)) {
    overviewStore.selectCategory('all')
  }

  if (selectedCategory.value === 'all') {
    handleSearch()
    return
  }

  // 刷新页面后恢复上次成功查询的快照，保留结果直至下一轮查询。
  const restored = restoreCategorySnapshot(selectedCategory.value)
  if (restored) {
    if (
      selectedCategory.value === 'up'
      && initialMid
      && appliedFilters.value
      && appliedFilters.value.text !== initialMid
    ) {
      clearCategorySnapshot('up')
      resetVideoResult()
      return
    }
    syncToolbarWithRestoredFilters(selectedCategory.value)
    lastQuerySignature = buildQuerySignature()
  }
})

// 页面被 KeepAlive 缓存后再次激活时，先同步路由参数，仅在条件变化时重新请求。
onActivated(() => {
  syncRouteQuery()
})
</script>

<template>
  <section class="overview" aria-labelledby="overview-title">
    <header class="overview-header section-toolbar">
      <h1 id="overview-title">{{ pageTitle }}</h1>
      <PageBackButton />
    </header>

    <OverviewToolbar
      v-model:category-id="categoryId"
      v-model:sort-by="sortBy"
      v-model:duration-preset="durationPreset"
      v-model:search-query="activeSearchInput"
      :selected-category="selectedCategory"
      :learning-categories="learningCategories"
      :search-placeholder="searchPlaceholder"
      :loading="loading"
      :categories-loading="categoriesLoading"
      @submit="handleSubmitSearch"
      @filter-change="handleFilterChange"
    />

    <p v-if="categoryError && selectedCategory !== 'up'" class="query-error" role="alert">
      分类加载失败：{{ categoryError }}
      <button class="query-button" type="button" :disabled="categoriesLoading" @click="retryLoadCategories">
        重试
      </button>
    </p>
    <p v-if="error" class="query-error" role="alert">{{ error }}</p>
    <UpProfileCard v-if="selectedCategory === 'up' && upInfo" :up-info="upInfo" />

    <section v-if="showEmptyFallback" class="empty-fallback" aria-label="放宽推荐条件">
      <p>当前方向或时长条件下暂无匹配视频，可以尝试放宽筛选范围：</p>
      <div class="empty-fallback__actions">
        <button
          v-if="categoryId !== 'other'"
          type="button"
          class="query-button"
          :disabled="loading"
          @click="handleSearchInAllDirections"
        >
          在全部方向中搜索
        </button>
        <button
          v-if="durationPreset !== 'all'"
          type="button"
          class="query-button"
          :disabled="loading"
          @click="handleResetDuration"
        >
          重置时长筛选
        </button>
      </div>
    </section>

    <DataTable
      :columns="columns"
      :rows="rows"
      :loading="loading"
      :loading-more="loadingMore"
      :searchable="selectedCategory !== 'search'"
      :remote-search="selectedCategory === 'all'"
      :search-keyword="activeTableSearchKeyword"
      empty-text="暂无查询结果"
      @reach-bottom="handleReachBottom"
      @search="handleAllTableSearch"
    >
      <template #cell-bvid="{ value }">
        <BvidLink :bvid="value" />
      </template>
      <template #cell-actions="{ row }">
        <VideoLinks
          :bvid="row.bvid"
          :analysis-query="recommendationAnalysisQuery"
        />
      </template>
    </DataTable>

    <footer v-if="hasResult" class="result-footer">
      <span role="status">{{ loadedStatusText }}</span>
    </footer>
  </section>
</template>

<style scoped>
.empty-fallback {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 14px 18px;
  background: var(--overview-accent-soft);
  border: 1px solid var(--overview-accent-border);
  border-radius: 14px;
}

.empty-fallback p {
  margin: 0;
  color: var(--overview-text);
  font-size: 13px;
  font-weight: 500;
}

.empty-fallback__actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.empty-fallback__actions .query-button {
  height: 32px;
  padding: 0 14px;
  font-size: 12px;
  background: var(--overview-panel);
}
</style>
