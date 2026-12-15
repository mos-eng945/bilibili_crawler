<script setup>
import { computed, onActivated, onMounted, watch } from 'vue'
import { useRoute } from 'vue-router'
import { storeToRefs } from 'pinia'
import BvidLink from '@/components/BvidLink.vue'
import DataTable from '@/components/DataTable.vue'
import OverviewToolbar from '@/components/OverviewToolbar.vue'
import PaginationBar from '@/components/PaginationBar.vue'
import UpProfileCard from '@/components/UpProfileCard.vue'
import VideoLinks from '@/components/VideoLinks.vue'
import { useOverviewVideos } from '@/composables/useOverviewVideos'
import { VIDEO_LIST_COLUMNS } from '@/config/videoListColumns'
import { useOverviewStore } from '@/stores'

const VALID_CATEGORIES = new Set(['all', 'search', 'up'])

const route = useRoute()
const overviewStore = useOverviewStore()
const {
  selectedCategory,
  searchQuery,
  categoryId,
  sortBy,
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
  recommendedCategoryName,
  page,
  loading,
  error,
  resetVideoResult,
  searchVideos,
  changePage,
} = useOverviewVideos()

const searchPlaceholder = computed(() => {
  if (selectedCategory.value === 'up') {
    return '输入 UP 主 MID'
  }
  return '输入学习关键词获取推荐'
})

// 各列表接口返回字段不同，只保留当前类型实际提供的列。
const columns = computed(() => {
  const visibleColumns = []

  for (const column of VIDEO_LIST_COLUMNS) {
    if (selectedCategory.value === 'search' && column.key === 'view_count') {
      continue
    }
    if (selectedCategory.value !== 'search' && column.key === 'relevance_score') {
      continue
    }
    if (selectedCategory.value === 'up' && column.key === 'up_name') {
      continue
    }
    if (
      selectedCategory.value === 'up' &&
      (column.key === 'tag_consistency' || column.key === 'tag_consistency_level')
    ) {
      continue
    }
    visibleColumns.push(column)
  }

  return visibleColumns
})

let lastQuerySignature = ''

function buildQuerySignature() {
  return JSON.stringify([
    selectedCategory.value,
    searchQuery.value.trim(),
    categoryId.value,
    sortBy.value,
  ])
}

function handleSearch() {
  lastQuerySignature = buildQuerySignature()
  return searchVideos({
    type: selectedCategory.value,
    text: searchQuery.value.trim(),
    categoryId: categoryId.value,
    sortBy: sortBy.value,
  }, searchPlaceholder.value)
}

function applyCategorySelection(category) {
  if (!VALID_CATEGORIES.has(category)) {
    return
  }

  if (selectedCategory.value !== category) {
    overviewStore.selectCategory(category)
    resetVideoResult()

    if (category === 'all') {
      handleSearch()
    } else if (searchQuery.value.trim()) {
      handleSearch()
    }
  }
}

function retryLoadCategories() {
  return overviewStore.loadCategories({ force: true })
}

watch(
  () => route.query.type,
  (nextType) => {
    if (typeof nextType === 'string' && VALID_CATEGORIES.has(nextType)) {
      applyCategorySelection(nextType)
    }
  },
)

onMounted(() => {
  overviewStore.loadCategories()

  if (typeof route.query.type === 'string' && VALID_CATEGORIES.has(route.query.type)) {
    overviewStore.selectCategory(route.query.type)
  } else if (!VALID_CATEGORIES.has(selectedCategory.value)) {
    overviewStore.selectCategory('all')
  }

  if (selectedCategory.value === 'all') {
    handleSearch()
  } else if (searchQuery.value.trim()) {
    handleSearch()
  }
})

// 页面被 KeepAlive 缓存后再次激活时，仅当外部修改了筛选条件（如热搜页跳转查推荐）才重新请求。
onActivated(() => {
  const nextSignature = buildQuerySignature()
  if (nextSignature === lastQuerySignature) {
    return
  }

  if (selectedCategory.value === 'all') {
    handleSearch()
  } else if (searchQuery.value.trim()) {
    handleSearch()
  }
})
</script>

<template>
  <section class="overview" aria-labelledby="overview-title">
    <header class="overview-header">
      <h1 id="overview-title">数据概览</h1>
    </header>

    <OverviewToolbar
      v-model:category-id="categoryId"
      v-model:sort-by="sortBy"
      v-model:search-query="searchQuery"
      :selected-category="selectedCategory"
      :learning-categories="learningCategories"
      :search-placeholder="searchPlaceholder"
      :loading="loading"
      :categories-loading="categoriesLoading"
      @submit="handleSearch"
    />

    <p v-if="categoryError && selectedCategory !== 'up'" class="query-error" role="alert">
      分类加载失败：{{ categoryError }}
      <button class="query-button" type="button" :disabled="categoriesLoading" @click="retryLoadCategories">
        重试
      </button>
    </p>
    <p v-if="error" class="query-error" role="alert">{{ error }}</p>
    <UpProfileCard v-if="selectedCategory === 'up' && upInfo" :up-info="upInfo" />
    <p v-if="recommendedCategoryName" class="query-note">推荐方向：{{ recommendedCategoryName }}</p>

    <DataTable :columns="columns" :rows="rows" :loading="loading" empty-text="暂无查询结果">
      <template #cell-bvid="{ value }">
        <BvidLink :bvid="value" />
      </template>
      <template #cell-actions="{ row }">
        <VideoLinks :bvid="row.bvid" />
      </template>
    </DataTable>

    <PaginationBar
      v-if="hasResult"
      :page="page"
      :has-more="hasMore"
      :total-count="totalCount"
      :show-pagination="selectedCategory !== 'up'"
      :loading="loading"
      @change="changePage"
    />
  </section>
</template>
