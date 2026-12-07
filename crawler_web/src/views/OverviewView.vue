<script setup>
import { computed, onMounted, ref, watch } from 'vue'
import DataTable from '@/components/DataTable.vue'
import OverviewToolbar from '@/components/OverviewToolbar.vue'
import PaginationBar from '@/components/PaginationBar.vue'
import VideoLinks from '@/components/VideoLinks.vue'
import { useOverviewVideos } from '@/composables/useOverviewVideos'
import { VIDEO_LIST_COLUMNS } from '@/config/videoListColumns'

const categories = [
  { id: 'all', label: '全部' },
  { id: 'hot', label: '热搜' },
  { id: 'search', label: '推荐' },
  { id: 'up', label: 'UP 主' },
]

// 筛选表单状态
const selectedCategory = ref('all')
const searchQuery = ref('')
const categoryId = ref('')
const sortBy = ref('score')

const {
  rows,
  hasResult,
  totalCount,
  hasMore,
  upName,
  recommendedCategoryName,
  page,
  loading,
  error,
  learningCategories,
  categoriesLoading,
  categoryError,
  loadCategories,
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
    visibleColumns.push(column)
  }

  return visibleColumns
})

function handleSearch() {
  return searchVideos({
    type: selectedCategory.value,
    text: searchQuery.value.trim(),
    categoryId: categoryId.value,
    sortBy: sortBy.value,
  }, searchPlaceholder.value)
}

watch(selectedCategory, () => {
  resetVideoResult()
  sortBy.value = selectedCategory.value === 'search' ? 'relevance' : 'score'

  if (selectedCategory.value === 'all') {
    handleSearch()
  }
})

onMounted(() => {
  loadCategories()
  handleSearch()
})
</script>

<template>
  <section class="overview" aria-labelledby="overview-title">
    <header class="overview-header">
      <h1 id="overview-title">数据概览</h1>
    </header>

    <nav class="category-tabs" aria-label="数据类型">
      <button
        v-for="category in categories"
        :key="category.id"
        type="button"
        :class="{ 'is-active': selectedCategory === category.id }"
        :aria-pressed="selectedCategory === category.id"
        @click="selectedCategory = category.id"
      >
        {{ category.label }}
      </button>
      <RouterLink to="/video">视频</RouterLink>
    </nav>

    <p v-if="selectedCategory === 'hot'" class="query-note">暂未提供热搜数据。</p>
    <template v-else>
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
        <button class="query-button" type="button" :disabled="categoriesLoading" @click="loadCategories">
          重试
        </button>
      </p>
      <p v-if="error" class="query-error" role="alert">{{ error }}</p>
      <p v-if="upName" class="query-note">UP 主：{{ upName }}</p>
      <p v-if="recommendedCategoryName" class="query-note">推荐方向：{{ recommendedCategoryName }}</p>

      <DataTable :columns="columns" :rows="rows" :loading="loading" empty-text="暂无查询结果">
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
    </template>
  </section>
</template>

<style scoped src="@/assets/data-query.css"></style>
