import { computed, onBeforeUnmount, ref, shallowRef } from 'vue'
import {
  getVideo,
  getVideoComments,
  getVideoDanmaku,
  getVideoSubtitles,
} from '@/api'

// 按查询类型显式调用对应的接口函数，不使用字典动态映射。
async function fetchVideoByType(bvid, type, cursor, signal, options = {}) {
  if (type === 'info') {
    return await getVideo(bvid, { signal })
  }

  if (type === 'comments') {
    return await getVideoComments(bvid, { cursor, signal })
  }

  if (type === 'danmaku') {
    return await getVideoDanmaku(bvid, {
      cursor,
      signal,
      cid: options.cid,
      sortBy: options.sortBy,
    })
  }

  if (type === 'subtitles') {
    return await getVideoSubtitles(bvid, { signal })
  }

  throw new Error('不支持的视频查询类型')
}

export function useVideoQuery() {
  // 接口返回的大列表与详情对象整体替换，使用 shallowRef 避免深度响应式代理开销。
  const video = shallowRef(null)
  const records = shallowRef([])
  const loading = ref(false)
  const error = ref('')
  const queried = ref(false)
  const nextCursor = ref(null)
  const availableCids = ref([])
  const hasMore = computed(() => nextCursor.value !== null)

  let activeRequest = null
  let currentBvid = ''
  let currentType = ''
  let currentOptions = {}

  function cancelActiveRequest() {
    if (activeRequest) {
      activeRequest.abort()
      activeRequest = null
    }
  }

  function reset() {
    cancelActiveRequest()
    loading.value = false
    error.value = ''
    video.value = null
    records.value = []
    queried.value = false
    nextCursor.value = null
    availableCids.value = []
    currentBvid = ''
    currentType = ''
    currentOptions = {}
  }

  // 统一更新列表记录与下一页游标。
  function updateRecords(data, currentCursor, isAppend) {
    if (!data || !Array.isArray(data.items)) {
      throw new Error('接口未返回有效的记录列表')
    }

    if (isAppend) {
      records.value = records.value.concat(data.items)
    } else {
      records.value = data.items
    }

    let upcomingCursor = null
    if (data.next_cursor !== undefined && data.next_cursor !== null) {
      upcomingCursor = data.next_cursor
    }

    // 如果返回的新游标与当前游标相同，停止继续翻页，防止死循环。
    if (upcomingCursor !== null && String(upcomingCursor) === String(currentCursor)) {
      nextCursor.value = null
    } else {
      nextCursor.value = upcomingCursor
    }
  }

  // 发起新的视频查询，先清空旧数据，再从第一页开始请求。
  async function queryVideo(bvidInput, type, options = {}) {
    if (loading.value) {
      return
    }

    reset()

    let trimmedBvid = ''
    if (typeof bvidInput === 'string') {
      trimmedBvid = bvidInput.trim()
    }

    if (!trimmedBvid) {
      error.value = '请输入视频 BV 号'
      return
    }

    const request = new AbortController()
    activeRequest = request
    loading.value = true

    try {
      const data = await fetchVideoByType(
        trimmedBvid,
        type,
        0,
        request.signal,
        options,
      )
      if (activeRequest !== request) {
        return
      }

      if (type === 'info') {
        video.value = data
      } else {
        updateRecords(data, 0, false)
        if (type === 'danmaku' && Array.isArray(data.cids)) {
          availableCids.value = data.cids
        }
      }

      queried.value = true
      currentBvid = trimmedBvid
      currentType = type
      currentOptions = { ...options }
    } catch (err) {
      if (activeRequest !== request || request.signal.aborted) {
        return
      }
      error.value = err.message || '查询失败，请重试'
    } finally {
      if (activeRequest === request) {
        activeRequest = null
        loading.value = false
      }
    }
  }

  // 加载下一页评论或弹幕；始终使用已查询成功的 BV 号，失败时保留已有记录。
  async function loadMore() {
    if (loading.value || !hasMore.value || !currentBvid) {
      return
    }

    const request = new AbortController()
    activeRequest = request
    loading.value = true
    error.value = ''

    const cursor = nextCursor.value

    try {
      const data = await fetchVideoByType(
        currentBvid,
        currentType,
        cursor,
        request.signal,
        currentOptions,
      )
      if (activeRequest !== request) {
        return
      }

      updateRecords(data, cursor, true)
    } catch (err) {
      if (activeRequest !== request || request.signal.aborted) {
        return
      }
      error.value = err.message || '加载更多失败，请重试'
    } finally {
      if (activeRequest === request) {
        activeRequest = null
        loading.value = false
      }
    }
  }

  onBeforeUnmount(reset)

  return {
    video,
    records,
    loading,
    error,
    queried,
    hasMore,
    availableCids,
    reset,
    queryVideo,
    loadMore,
  }
}
