import { ref, shallowRef, watch } from 'vue'
import { defineStore } from 'pinia'
import { getCategories } from '@/api'
import { DEFAULT_RECOMMEND_WEIGHTS } from '@/config/recommendOptions'

export const useOverviewStore = defineStore('overview', () => {
  // 数据概览筛选状态，切换页面后保留当前选择。
  const selectedCategory = ref('all')
  const searchQuery = ref('')
  const upMidQuery = ref('')
  const categoryId = ref('')
  const sortBy = ref('score')
  const durationPreset = ref('all')
  const recommendWeights = ref({ ...DEFAULT_RECOMMEND_WEIGHTS })

  // 旧版推荐页的 popularity 排序已并入 score，避免旧状态让下拉框显示为空。
  watch(sortBy, (value) => {
    if (value === 'popularity') {
      sortBy.value = 'score'
    }
  })

  // 学习方向下拉选项，跨页面复用以减少重复请求。
  const learningCategories = shallowRef([])
  const categoriesLoading = ref(false)
  const categoryError = ref('')

  let categoryRequest = null

  function cancelCategoryRequest() {
    if (categoryRequest) {
      categoryRequest.abort()
      categoryRequest = null
    }
  }

  function selectCategory(category) {
    selectedCategory.value = category
    if (category === 'search') {
      sortBy.value = 'relevance'
    } else {
      sortBy.value = 'score'
    }
  }

  function resetFilters() {
    selectedCategory.value = 'all'
    searchQuery.value = ''
    upMidQuery.value = ''
    categoryId.value = ''
    sortBy.value = 'score'
    durationPreset.value = 'all'
    recommendWeights.value = { ...DEFAULT_RECOMMEND_WEIGHTS }
  }

  async function loadCategories(options = {}) {
    const force = Boolean(options.force)

    if (categoriesLoading.value) {
      return
    }
    if (!force && learningCategories.value.length > 0) {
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

  return {
    selectedCategory,
    searchQuery,
    upMidQuery,
    categoryId,
    sortBy,
    durationPreset,
    recommendWeights,
    learningCategories,
    categoriesLoading,
    categoryError,
    selectCategory,
    resetFilters,
    loadCategories,
    cancelCategoryRequest,
  }
})
