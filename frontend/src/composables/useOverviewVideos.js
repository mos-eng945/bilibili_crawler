import { onBeforeUnmount, ref, shallowRef } from 'vue'
import { getUpVideos, getVideos, recommendVideos } from '@/api'
import {
  normalizeRecommendWeights,
  resolveDurationRange,
} from '@/config/recommendOptions'
import { useAuthStore, useOverviewStore } from '@/stores'

const PAGE_SIZE = 20

function resolveCategoryDisplayName(categoryId, fallbackName, learningCategories) {
  if (categoryId === 'other') {
    return '全部方向'
  }

  if (Array.isArray(learningCategories)) {
    for (const item of learningCategories) {
      if (item.id === categoryId && item.name) {
        return item.name
      }
    }
  }

  if (fallbackName) {
    return fallbackName
  }
  return categoryId || ''
}

// 根据筛选类型请求对应接口，并整理成页面状态所需的数据。
async function fetchVideosByFilters(filters, signal, authToken) {
  if (filters.type === 'all') {
    const result = await getVideos({
      category_id: filters.categoryId,
      keyword: filters.keyword,
      sort_by: filters.sortBy,
      page: filters.page,
      page_size: PAGE_SIZE,
    }, { signal })

    const videoList = []
    if (Array.isArray(result.videos)) {
      for (const item of result.videos) {
        videoList.push({ ...item })
      }
    }

    return {
      items: videoList,
      total: result.total,
      hasMore: filters.page * PAGE_SIZE < result.total,
      upName: '',
      upInfo: null,
      categoryName: '',
      recommendedCategory: null,
      candidates: [],
    }
  }

  if (filters.type === 'up') {
    const result = await getUpVideos(filters.text, {
      signal,
      refresh: Boolean(filters.force),
    })
    const videoList = []
    if (Array.isArray(result.videos)) {
      for (const item of result.videos) {
        videoList.push({ ...item })
      }
    }

    let faceUrl = ''
    if (result.face_url) {
      faceUrl = result.face_url
    } else if (result.up_face) {
      faceUrl = result.up_face
    }

    let followerCount = null
    if (typeof result.follower_count === 'number' && Number.isFinite(result.follower_count)) {
      followerCount = result.follower_count
    } else if (typeof result.up_follower_count === 'number' && Number.isFinite(result.up_follower_count)) {
      followerCount = result.up_follower_count
    }

    return {
      items: videoList,
      total: videoList.length,
      hasMore: false,
      upName: result.up_name || '',
      upInfo: {
        mid: result.mid || filters.text,
        upName: result.up_name || '',
        faceUrl,
        followerCount,
        videoCount: videoList.length,
      },
      categoryName: '',
      recommendedCategory: null,
      candidates: [],
    }
  }

  if (filters.type === 'search') {
    let selectedCategoryId = null
    if (filters.categoryId) {
      selectedCategoryId = filters.categoryId
    }

    const requestFilters = {
      sort_by: filters.sortBy,
    }
    const { durationMin, durationMax } = resolveDurationRange(filters.durationPreset)
    if (durationMin !== null) {
      requestFilters.duration_min = durationMin
    }
    if (durationMax !== null) {
      requestFilters.duration_max = durationMax
    }

    const requestPayload = {
      query: filters.text,
      category_id: selectedCategoryId,
      page: filters.page,
      limit: PAGE_SIZE,
      filters: requestFilters,
    }

    if (filters.weights) {
      requestPayload.weights = normalizeRecommendWeights(filters.weights)
    }
    if (filters.force) {
      requestPayload.force = true
    }

    const result = await recommendVideos(requestPayload, {
      signal,
      token: authToken,
    })

    const recommendationList = []
    if (Array.isArray(result.recommendations)) {
      for (const item of result.recommendations) {
        recommendationList.push({ ...item })
      }
    }

    let recommendedCategory = null
    let matchedName = ''
    if (result.category && result.category.id) {
      matchedName = resolveCategoryDisplayName(
        result.category.id,
        result.category.name,
        filters.learningCategories,
      )
      recommendedCategory = {
        id: result.category.id,
        name: matchedName,
      }
    } else if (result.category && result.category.name) {
      matchedName = result.category.name
      recommendedCategory = {
        id: '',
        name: matchedName,
      }
    }

    const candidateList = []
    if (Array.isArray(result.candidates)) {
      for (const candidate of result.candidates) {
        if (!candidate || !candidate.id) {
          continue
        }
        candidateList.push({
          id: candidate.id,
          name: resolveCategoryDisplayName(
            candidate.id,
            candidate.name,
            filters.learningCategories,
          ),
        })
      }
    }

    let total = null
    if (typeof result.total === 'number' && Number.isFinite(result.total)) {
      total = result.total
    }
    let hasMore = recommendationList.length === PAGE_SIZE
    if (typeof result.has_more === 'boolean') {
      hasMore = result.has_more
    } else if (total !== null) {
      hasMore = filters.page * PAGE_SIZE < total
    }

    return {
      items: recommendationList,
      total,
      hasMore,
      upName: '',
      upInfo: null,
      categoryName: matchedName,
      recommendedCategory,
      candidates: candidateList,
    }
  }

  throw new Error('当前数据类型暂不可查询')
}

export function useOverviewVideos() {
  const authStore = useAuthStore()
  const overviewStore = useOverviewStore()

  // 视频列表结果与分页状态，大数组使用 shallowRef 避免逐字段深度代理。
  const rows = shallowRef([])
  const hasResult = ref(false)
  const totalCount = ref(null)
  const hasMore = ref(false)
  const upName = ref('')
  const upInfo = shallowRef(null)
  const recommendedCategoryName = ref('')
  const recommendedCategory = shallowRef(null)
  const recommendedCandidates = shallowRef([])
  const page = ref(1)
  const appliedFilters = ref(null)
  const loading = ref(false)
  const loadingMore = ref(false)
  const error = ref('')

  let videoRequest = null

  function cancelVideoRequest() {
    if (videoRequest) {
      videoRequest.abort()
      videoRequest = null
    }
  }

  function buildSerializableFilters(filters) {
    if (!filters) {
      return null
    }
    return {
      type: filters.type,
      text: filters.text,
      keyword: filters.keyword || '',
      categoryId: filters.categoryId,
      sortBy: filters.sortBy,
      durationPreset: filters.durationPreset || 'all',
      weights: filters.weights || null,
      force: Boolean(filters.force),
      page: filters.page || 1,
    }
  }

  function saveCategorySnapshot(category) {
    if (!category || !hasResult.value) {
      return
    }
    overviewStore.setCategorySnapshot(category, {
      rows: rows.value,
      hasResult: hasResult.value,
      totalCount: totalCount.value,
      hasMore: hasMore.value,
      upName: upName.value,
      upInfo: upInfo.value,
      recommendedCategoryName: recommendedCategoryName.value,
      recommendedCategory: recommendedCategory.value,
      recommendedCandidates: recommendedCandidates.value,
      page: page.value,
      appliedFilters: buildSerializableFilters(appliedFilters.value),
    })
  }

  function restoreCategorySnapshot(category) {
    cancelVideoRequest()
    loading.value = false
    loadingMore.value = false
    error.value = ''

    const snapshot = overviewStore.getCategorySnapshot(category)
    if (!snapshot) {
      return false
    }

    rows.value = snapshot.rows
    hasResult.value = snapshot.hasResult
    totalCount.value = snapshot.totalCount
    hasMore.value = snapshot.hasMore
    upName.value = snapshot.upName
    upInfo.value = snapshot.upInfo
    recommendedCategoryName.value = snapshot.recommendedCategoryName
    recommendedCategory.value = snapshot.recommendedCategory
    recommendedCandidates.value = snapshot.recommendedCandidates
    page.value = snapshot.page
    appliedFilters.value = snapshot.appliedFilters
    return true
  }

  function clearCategorySnapshot(category) {
    if (category) {
      overviewStore.removeCategorySnapshot(category)
    }
  }

  function resetVideoResult() {
    cancelVideoRequest()
    loading.value = false
    loadingMore.value = false
    error.value = ''
    rows.value = []
    hasResult.value = false
    totalCount.value = null
    hasMore.value = false
    upName.value = ''
    upInfo.value = null
    recommendedCategoryName.value = ''
    recommendedCategory.value = null
    recommendedCandidates.value = []
    appliedFilters.value = null
    page.value = 1
  }

  function applyQueryResult(parsed) {
    rows.value = parsed.items
    totalCount.value = parsed.total
    hasMore.value = parsed.hasMore
    upName.value = parsed.upName
    upInfo.value = parsed.upInfo
    recommendedCategoryName.value = parsed.categoryName
    recommendedCategory.value = parsed.recommendedCategory
    recommendedCandidates.value = parsed.candidates
    hasResult.value = true
  }

  function appendQueryResult(parsed) {
    const existingBvids = new Set()
    for (const item of rows.value) {
      if (item && item.bvid) {
        existingBvids.add(item.bvid)
      }
    }

    const merged = [...rows.value]
    for (const item of parsed.items) {
      if (item && item.bvid && existingBvids.has(item.bvid)) {
        continue
      }
      if (item && item.bvid) {
        existingBvids.add(item.bvid)
      }
      merged.push(item)
    }

    rows.value = merged
    totalCount.value = parsed.total
    hasMore.value = parsed.hasMore && parsed.items.length > 0
  }

  // 执行一次视频列表请求，append 为 true 时追加到当前列表末尾。
  async function executeVideoQuery(filters, options = {}) {
    const append = Boolean(options.append)
    const request = new AbortController()
    videoRequest = request

    if (append) {
      loadingMore.value = true
    } else {
      loading.value = true
    }
    error.value = ''

    try {
      const parsed = await fetchVideosByFilters(
        filters,
        request.signal,
        authStore.token,
      )
      if (videoRequest !== request) {
        return false
      }

      if (append) {
        appendQueryResult(parsed)
      } else {
        applyQueryResult(parsed)
      }
      return true
    } catch (err) {
      if (videoRequest === request && !request.signal.aborted) {
        error.value = err.message || '加载失败，请重试'
      }
      return false
    } finally {
      if (videoRequest === request) {
        videoRequest = null
        if (append) {
          loadingMore.value = false
        } else {
          loading.value = false
        }
      }
    }
  }

  async function searchVideos(filters, emptyTextMessage) {
    if (loading.value && filters.type !== 'all') {
      return
    }

    let copiedWeights = null
    if (filters.weights) {
      copiedWeights = { ...filters.weights }
    }

    let normalizedKeyword = ''
    if (typeof filters.keyword === 'string') {
      normalizedKeyword = filters.keyword.trim()
    }

    const submittedFilters = {
      type: filters.type,
      text: filters.text,
      keyword: normalizedKeyword,
      categoryId: filters.categoryId,
      sortBy: filters.sortBy,
      durationPreset: filters.durationPreset || 'all',
      weights: copiedWeights,
      learningCategories: filters.learningCategories || [],
      force: Boolean(filters.force),
      page: 1,
    }

    // 校验不通过时仅提示错误，保留上次查询结果直到下一轮有效查询。
    if (submittedFilters.type !== 'all' && !submittedFilters.text) {
      error.value = emptyTextMessage
      return
    }

    cancelVideoRequest()
    loadingMore.value = false

    const succeeded = await executeVideoQuery(submittedFilters)
    if (succeeded) {
      page.value = 1
      appliedFilters.value = submittedFilters
      saveCategorySnapshot(submittedFilters.type)
    }
  }

  async function loadNextPage() {
    if (loading.value || loadingMore.value || !hasMore.value || !appliedFilters.value) {
      return
    }

    const nextPage = page.value + 1
    // 下滑追加复用上次成功查询的筛选条件，且不重复写入搜索历史。
    const nextFilters = {
      type: appliedFilters.value.type,
      text: appliedFilters.value.text,
      keyword: appliedFilters.value.keyword || '',
      categoryId: appliedFilters.value.categoryId,
      sortBy: appliedFilters.value.sortBy,
      durationPreset: appliedFilters.value.durationPreset,
      weights: appliedFilters.value.weights,
      learningCategories: appliedFilters.value.learningCategories,
      force: false,
      page: nextPage,
    }

    const succeeded = await executeVideoQuery(nextFilters, { append: true })
    if (succeeded) {
      page.value = nextPage
      appliedFilters.value = nextFilters
      saveCategorySnapshot(nextFilters.type)
    }
  }

  onBeforeUnmount(() => {
    cancelVideoRequest()
  })

  return {
    rows,
    hasResult,
    totalCount,
    hasMore,
    upName,
    upInfo,
    recommendedCategoryName,
    recommendedCategory,
    recommendedCandidates,
    page,
    appliedFilters,
    loading,
    loadingMore,
    error,
    saveCategorySnapshot,
    restoreCategorySnapshot,
    clearCategorySnapshot,
    resetVideoResult,
    searchVideos,
    loadNextPage,
  }
}
