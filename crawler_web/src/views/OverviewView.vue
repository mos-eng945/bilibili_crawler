<script setup>
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { Search } from '@lucide/vue'
import { getCategories, getUpVideos, getVideos, recommendVideos } from '@/api'
import { token } from '@/auth'
import DataTable from '@/components/DataTable.vue'
import VideoLinks from '@/components/VideoLinks.vue'
import { VIDEO_LIST_COLUMNS } from '@/config/videoListColumns'

const PAGE_SIZE = 20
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
const page = ref(1)
const appliedFilters = ref(null)

// 视频列表查询结果状态
const rows = ref([])
const hasResult = ref(false)
const totalCount = ref(null)
const hasMore = ref(false)
const upName = ref('')
const recommendedCategoryName = ref('')
const loading = ref(false)
const error = ref('')

// 学习方向下拉框状态
const learningCategories = ref([])
const categoriesLoading = ref(false)
const categoryError = ref('')

let videoRequest = null
let categoryRequest = null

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
    if (selectedCategory.value === 'up' && column.key === 'up_name') {
      continue
    }
    visibleColumns.push(column)
  }

  return visibleColumns
})

function cancelVideoRequest() {
  if (videoRequest) {
    videoRequest.abort()
    videoRequest = null
  }
}

function cancelCategoryRequest() {
  if (categoryRequest) {
    categoryRequest.abort()
    categoryRequest = null
  }
}

function resetVideoResult() {
  cancelVideoRequest()
  loading.value = false
  error.value = ''
  rows.value = []
  hasResult.value = false
  totalCount.value = null
  hasMore.value = false
  upName.value = ''
  recommendedCategoryName.value = ''
}

// 加载顶部的学习方向下拉选项。
async function loadCategories() {
  if (categoriesLoading.value) {
    return
  }

  cancelCategoryRequest()
  const request = new AbortController()
  categoryRequest = request
  categoriesLoading.value = true
  categoryError.value = ''

  try {
    const result = await getCategories({ signal: request.signal })
    if (categoryRequest !== request) {
      return
    }

    if (Array.isArray(result.categories)) {
      learningCategories.value = result.categories
    } else {
      learningCategories.value = []
    }
  } catch (err) {
    if (categoryRequest === request && !request.signal.aborted) {
      categoryError.value = err.message || '加载失败，请重试'
    }
  } finally {
    if (categoryRequest === request) {
      categoryRequest = null
      categoriesLoading.value = false
    }
  }
}

// 根据筛选类型请求对应接口，并整理成页面状态所需的数据。
async function fetchByFilters(filters, signal) {
  if (filters.type === 'all') {
    const result = await getVideos({
      category_id: filters.categoryId,
      sort_by: filters.sortBy,
      page: filters.page,
      page_size: PAGE_SIZE,
    }, { signal })

    let videoList = []
    if (Array.isArray(result.videos)) {
      videoList = result.videos
    }
    return {
      items: videoList,
      total: result.total,
      hasMore: filters.page * PAGE_SIZE < result.total,
      upName: '',
      categoryName: '',
    }
  }

  if (filters.type === 'up') {
    const result = await getUpVideos(filters.text, { signal })
    let videoList = []
    if (Array.isArray(result.videos)) {
      videoList = result.videos
    }

    return {
      items: videoList,
      total: videoList.length,
      hasMore: false,
      upName: result.up_name || '',
      categoryName: '',
    }
  }

  if (filters.type === 'search') {
    let selectedCategoryId = null
    if (filters.categoryId) {
      selectedCategoryId = filters.categoryId
    }

    const result = await recommendVideos({
      query: filters.text,
      category_id: selectedCategoryId,
      page: filters.page,
      limit: PAGE_SIZE,
      filters: { sort_by: filters.sortBy },
    }, {
      signal,
      token: token.value,
    })

    let recommendationList = []
    if (Array.isArray(result.recommendations)) {
      recommendationList = result.recommendations
    }

    let matchedName = ''
    if (result.category && result.category.name) {
      matchedName = result.category.name
    }

    // 推荐接口没有总数，当前页满一页时才允许继续翻页。
    return {
      items: recommendationList,
      total: null,
      hasMore: recommendationList.length === PAGE_SIZE,
      upName: '',
      categoryName: matchedName,
    }
  }

  throw new Error('当前数据类型暂不可查询')
}

function applyQueryResult(parsed) {
  rows.value = parsed.items
  totalCount.value = parsed.total
  hasMore.value = parsed.hasMore
  upName.value = parsed.upName
  recommendedCategoryName.value = parsed.categoryName
  hasResult.value = true
}

// 执行一次视频列表请求，返回是否请求成功。
async function executeVideoQuery(filters) {
  const request = new AbortController()
  videoRequest = request
  loading.value = true
  error.value = ''

  try {
    const parsed = await fetchByFilters(filters, request.signal)
    if (videoRequest !== request) {
      return false
    }

    applyQueryResult(parsed)
    return true
  } catch (err) {
    if (videoRequest === request && !request.signal.aborted) {
      error.value = err.message || '加载失败，请重试'
    }
    return false
  } finally {
    if (videoRequest === request) {
      videoRequest = null
      loading.value = false
    }
  }
}

async function searchVideos() {
  if (loading.value || selectedCategory.value === 'hot') {
    return
  }

  resetVideoResult()
  appliedFilters.value = null
  page.value = 1

  const filters = {
    type: selectedCategory.value,
    text: searchQuery.value.trim(),
    categoryId: categoryId.value,
    sortBy: sortBy.value,
    page: 1,
  }

  if (filters.type !== 'all' && !filters.text) {
    error.value = searchPlaceholder.value
    return
  }

  const succeeded = await executeVideoQuery(filters)
  if (succeeded) {
    appliedFilters.value = filters
  }
}

async function changePage(nextPage) {
  if (loading.value || !appliedFilters.value || nextPage < 1) {
    return
  }

  // 翻页复用上次成功查询的筛选条件，失败时保留当前页结果。
  const filters = {
    type: appliedFilters.value.type,
    text: appliedFilters.value.text,
    categoryId: appliedFilters.value.categoryId,
    sortBy: appliedFilters.value.sortBy,
    page: nextPage,
  }

  const succeeded = await executeVideoQuery(filters)
  if (succeeded) {
    page.value = nextPage
    appliedFilters.value = filters
  }
}

watch(selectedCategory, () => {
  resetVideoResult()
  appliedFilters.value = null
  page.value = 1

  if (selectedCategory.value === 'all') {
    searchVideos()
  }
})

onMounted(() => {
  loadCategories()
  searchVideos()
})

onBeforeUnmount(() => {
  cancelVideoRequest()
  cancelCategoryRequest()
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
      <form class="overview-toolbar query-controls" role="search" @submit.prevent="searchVideos">
        <template v-if="selectedCategory !== 'up'">
          <label for="learning-category">学习方向</label>
          <select id="learning-category" v-model="categoryId" :disabled="loading || categoriesLoading">
            <option value="">全部方向</option>
            <option v-for="category in learningCategories" :key="category.id" :value="category.id">
              {{ category.name }}
            </option>
          </select>
          <label for="video-sort">排序</label>
          <select id="video-sort" v-model="sortBy" :disabled="loading">
            <option value="score">评分</option>
            <option value="view">播放量</option>
            <option value="time">发布时间</option>
          </select>
        </template>

        <div v-if="selectedCategory !== 'all'" class="data-search">
          <Search :size="16" aria-hidden="true" />
          <label class="sr-only" for="overview-search">{{ searchPlaceholder }}</label>
          <input
            id="overview-search"
            v-model="searchQuery"
            type="search"
            :placeholder="searchPlaceholder"
            :disabled="loading"
          />
        </div>
        <button class="query-button" type="submit" :disabled="loading">查询</button>
      </form>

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

      <footer v-if="hasResult" class="result-footer">
        <span v-if="totalCount !== null && totalCount !== undefined" role="status">共 {{ totalCount }} 条</span>
        <template v-if="selectedCategory !== 'up'">
          <button type="button" :disabled="loading || page === 1" @click="changePage(page - 1)">
            上一页
          </button>
          <span>第 {{ page }} 页</span>
          <button type="button" :disabled="loading || !hasMore" @click="changePage(page + 1)">
            下一页
          </button>
        </template>
      </footer>
    </template>
  </section>
</template>

<style scoped src="@/assets/data-query.css"></style>
