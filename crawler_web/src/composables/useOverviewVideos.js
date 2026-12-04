import { onBeforeUnmount, ref } from 'vue'
import { getCategories, getUpVideos, getVideos, recommendVideos } from '@/api'
import { token } from '@/auth'

const PAGE_SIZE = 20

// 根据筛选类型请求对应接口，并整理成页面状态所需的数据。
async function fetchVideosByFilters(filters, signal) {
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

export function useOverviewVideos() {
  // 视频列表结果与分页状态
  const rows = ref([])
  const hasResult = ref(false)
  const totalCount = ref(null)
  const hasMore = ref(false)
  const upName = ref('')
  const recommendedCategoryName = ref('')
  const page = ref(1)
  const appliedFilters = ref(null)
  const loading = ref(false)
  const error = ref('')

  // 学习方向下拉选项状态
  const learningCategories = ref([])
  const categoriesLoading = ref(false)
  const categoryError = ref('')

  let videoRequest = null
  let categoryRequest = null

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
    appliedFilters.value = null
    page.value = 1
  }

  function applyQueryResult(parsed) {
    rows.value = parsed.items
    totalCount.value = parsed.total
    hasMore.value = parsed.hasMore
    upName.value = parsed.upName
    recommendedCategoryName.value = parsed.categoryName
    hasResult.value = true
  }

  // 加载学习方向下拉选项。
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

  // 执行一次视频列表请求，返回是否请求成功。
  async function executeVideoQuery(filters) {
    const request = new AbortController()
    videoRequest = request
    loading.value = true
    error.value = ''

    try {
      const parsed = await fetchVideosByFilters(filters, request.signal)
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

  async function searchVideos(filters, emptyTextMessage) {
    if (loading.value || filters.type === 'hot') {
      return
    }

    resetVideoResult()

    const submittedFilters = {
      type: filters.type,
      text: filters.text,
      categoryId: filters.categoryId,
      sortBy: filters.sortBy,
      page: 1,
    }

    if (submittedFilters.type !== 'all' && !submittedFilters.text) {
      error.value = emptyTextMessage
      return
    }

    const succeeded = await executeVideoQuery(submittedFilters)
    if (succeeded) {
      appliedFilters.value = submittedFilters
    }
  }

  async function changePage(nextPage) {
    if (loading.value || !appliedFilters.value || nextPage < 1) {
      return
    }

    // 翻页复用上次成功查询的筛选条件，失败时保留当前页结果。
    const nextFilters = {
      type: appliedFilters.value.type,
      text: appliedFilters.value.text,
      categoryId: appliedFilters.value.categoryId,
      sortBy: appliedFilters.value.sortBy,
      page: nextPage,
    }

    const succeeded = await executeVideoQuery(nextFilters)
    if (succeeded) {
      page.value = nextPage
      appliedFilters.value = nextFilters
    }
  }

  onBeforeUnmount(() => {
    cancelVideoRequest()
    cancelCategoryRequest()
  })

  return {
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
  }
}
