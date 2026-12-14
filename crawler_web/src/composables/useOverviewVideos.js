import { onBeforeUnmount, ref, shallowRef } from 'vue'
import { getUpVideos, getVideos, recommendVideos } from '@/api'
import { formatTagConsistencyLevel } from '@/config/analysisFields'
import { useAuthStore } from '@/stores'

const PAGE_SIZE = 20

// 根据筛选类型请求对应接口，并整理成页面状态所需的数据。
async function fetchVideosByFilters(filters, signal, authToken) {
  if (filters.type === 'all') {
    const result = await getVideos({
      category_id: filters.categoryId,
      sort_by: filters.sortBy,
      page: filters.page,
      page_size: PAGE_SIZE,
    }, { signal })

    const videoList = []
    if (Array.isArray(result.videos)) {
      for (const item of result.videos) {
        videoList.push({
          ...item,
          tag_consistency_level: formatTagConsistencyLevel(item.tag_consistency_level),
        })
      }
    }

    return {
      items: videoList,
      total: result.total,
      hasMore: filters.page * PAGE_SIZE < result.total,
      upName: '',
      upInfo: null,
      categoryName: '',
    }
  }

  if (filters.type === 'up') {
    const result = await getUpVideos(filters.text, { signal })
    const videoList = []
    if (Array.isArray(result.videos)) {
      for (const item of result.videos) {
        videoList.push({
          ...item,
          tag_consistency_level: formatTagConsistencyLevel(item.tag_consistency_level),
        })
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
      token: authToken,
    })

    const recommendationList = []
    if (Array.isArray(result.recommendations)) {
      for (const item of result.recommendations) {
        const detail = item.detail || {}
        let tagConsistency = null
        if (detail.tag_consistency !== undefined) {
          tagConsistency = detail.tag_consistency
        } else if (item.tag_consistency !== undefined) {
          tagConsistency = item.tag_consistency
        }

        let rawLevel = ''
        if (detail.tag_consistency_level) {
          rawLevel = detail.tag_consistency_level
        } else if (item.tag_consistency_level) {
          rawLevel = item.tag_consistency_level
        }

        recommendationList.push({
          ...item,
          tag_consistency: tagConsistency,
          tag_consistency_level: formatTagConsistencyLevel(rawLevel),
        })
      }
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
      upInfo: null,
      categoryName: matchedName,
    }
  }

  throw new Error('当前数据类型暂不可查询')
}

export function useOverviewVideos() {
  const authStore = useAuthStore()

  // 视频列表结果与分页状态，大数组使用 shallowRef 避免逐字段深度代理。
  const rows = shallowRef([])
  const hasResult = ref(false)
  const totalCount = ref(null)
  const hasMore = ref(false)
  const upName = ref('')
  const upInfo = shallowRef(null)
  const recommendedCategoryName = ref('')
  const page = ref(1)
  const appliedFilters = ref(null)
  const loading = ref(false)
  const error = ref('')

  let videoRequest = null

  function cancelVideoRequest() {
    if (videoRequest) {
      videoRequest.abort()
      videoRequest = null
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
    upInfo.value = null
    recommendedCategoryName.value = ''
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
    hasResult.value = true
  }

  // 执行一次视频列表请求，返回是否请求成功。
  async function executeVideoQuery(filters) {
    const request = new AbortController()
    videoRequest = request
    loading.value = true
    error.value = ''

    try {
      const parsed = await fetchVideosByFilters(filters, request.signal, authStore.token)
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
  })

  return {
    rows,
    hasResult,
    totalCount,
    hasMore,
    upName,
    upInfo,
    recommendedCategoryName,
    page,
    loading,
    error,
    resetVideoResult,
    searchVideos,
    changePage,
  }
}
