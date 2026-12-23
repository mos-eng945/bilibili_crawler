import { ref, shallowRef, watch } from 'vue'
import { defineStore } from 'pinia'
import { getCategories } from '@/api'
import { DEFAULT_RECOMMEND_WEIGHTS } from '@/config/recommendOptions'

export const OVERVIEW_SNAPSHOTS_KEY = 'crawler-web-overview-snapshots'

function readStoredSnapshots() {
  const snapshots = new Map()
  if (typeof sessionStorage === 'undefined') {
    return snapshots
  }

  const raw = sessionStorage.getItem(OVERVIEW_SNAPSHOTS_KEY)
  if (!raw) {
    return snapshots
  }

  try {
    const parsed = JSON.parse(raw)
    if (parsed && typeof parsed === 'object') {
      for (const [key, value] of Object.entries(parsed)) {
        if (value && typeof value === 'object' && value.hasResult) {
          snapshots.set(key, value)
        }
      }
    }
  } catch {
    sessionStorage.removeItem(OVERVIEW_SNAPSHOTS_KEY)
  }

  return snapshots
}

function writeStoredSnapshots(snapshots) {
  if (typeof sessionStorage === 'undefined') {
    return
  }

  if (snapshots.size === 0) {
    sessionStorage.removeItem(OVERVIEW_SNAPSHOTS_KEY)
    return
  }

  const payload = {}
  for (const [key, value] of snapshots.entries()) {
    payload[key] = value
  }

  try {
    sessionStorage.setItem(OVERVIEW_SNAPSHOTS_KEY, JSON.stringify(payload))
  } catch {
    // 浏览器存储空间不足时退回仅内存缓存，不影响当前会话使用。
  }
}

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

  // 各标签上次成功查询的快照，保留至下一次查询覆盖或退出登录。
  const categorySnapshots = readStoredSnapshots()

  let categoryRequest = null

  function getCategorySnapshot(category) {
    if (!category) {
      return null
    }
    return categorySnapshots.get(category) || null
  }

  function setCategorySnapshot(category, snapshot) {
    if (!category || !snapshot) {
      return
    }
    categorySnapshots.set(category, snapshot)
    writeStoredSnapshots(categorySnapshots)
  }

  function removeCategorySnapshot(category) {
    if (!category) {
      return
    }
    categorySnapshots.delete(category)
    writeStoredSnapshots(categorySnapshots)
  }

  function clearAllSnapshots() {
    categorySnapshots.clear()
    writeStoredSnapshots(categorySnapshots)
  }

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
    getCategorySnapshot,
    setCategorySnapshot,
    removeCategorySnapshot,
    clearAllSnapshots,
  }
})
