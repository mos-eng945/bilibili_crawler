import { computed, onBeforeUnmount, ref, shallowRef } from 'vue'
import {
  crawlVideoComments,
  crawlVideoDanmaku,
  crawlVideoInfo,
  crawlVideoSubtitles,
  getTasks,
  getVideo,
  getVideoComments,
  getVideoDanmaku,
  getVideoSubtitles,
  stopVideoCrawl,
} from '@/api'
import { pinia, useAuthStore } from '@/stores'

// 按查询类型显式调用对应的接口函数，不使用字典动态映射。
async function fetchVideoByType(bvid, type, cursor, signal, options = {}) {
  if (type === 'info') {
    return await getVideo(bvid, { signal })
  }

  if (type === 'comments') {
    return await getVideoComments(bvid, {
      cursor,
      signal,
      keyword: options.keyword,
    })
  }

  if (type === 'danmaku') {
    return await getVideoDanmaku(bvid, {
      cursor,
      signal,
      cid: options.cid,
      sortBy: options.sortBy,
      keyword: options.keyword,
    })
  }

  if (type === 'subtitles') {
    return await getVideoSubtitles(bvid, { signal })
  }

  throw new Error('不支持的视频查询类型')
}

async function crawlVideoByType(bvid, type, signal) {
  if (type === 'info') {
    return await crawlVideoInfo(bvid, { signal, asyncRest: true })
  }

  if (type === 'comments') {
    return await crawlVideoComments(bvid, { signal })
  }

  if (type === 'danmaku') {
    return await crawlVideoDanmaku(bvid, { signal })
  }

  if (type === 'subtitles') {
    return await crawlVideoSubtitles(bvid, { signal })
  }

  throw new Error('不支持的视频采集类型')
}

// 判断视频详情是否仅包含列表导入的简略信息（缺少分区和互动统计）。
function isIncompleteVideoInfo(data) {
  if (!data || typeof data !== 'object') {
    return true
  }

  const tid = Number(data.tid || 0)
  const partitionName = String(data.partition_name || '').trim()
  const likeCount = Number(data.like_count || 0)
  const coinCount = Number(data.coin_count || 0)
  const favoriteCount = Number(data.favorite_count || 0)

  if (
    tid === 0
    && !partitionName
    && likeCount === 0
    && coinCount === 0
    && favoriteCount === 0
  ) {
    return true
  }

  return false
}

export function useVideoQuery() {
  // 接口返回的大列表与详情对象整体替换，使用 shallowRef 避免深度响应式代理开销。
  const video = shallowRef(null)
  const records = shallowRef([])
  const loading = ref(false)
  const loadingMore = ref(false)
  const crawling = ref(false)
  const backgroundCrawling = ref(false)
  const backgroundCrawlBvid = ref('')
  const error = ref('')
  const notice = ref('')
  const queried = ref(false)
  const nextCursor = ref(null)
  const availableCids = ref([])
  const hasMore = computed(() => nextCursor.value !== null)

  let activeRequest = null
  let backgroundPollTimer = null
  let backgroundPollController = null
  let currentBvid = ''
  let currentType = ''
  let currentOptions = {}

  function stopBackgroundPolling(clearState = false) {
    if (backgroundPollTimer !== null) {
      clearTimeout(backgroundPollTimer)
      backgroundPollTimer = null
    }
    if (backgroundPollController) {
      backgroundPollController.abort()
      backgroundPollController = null
    }
    if (clearState) {
      backgroundCrawling.value = false
      backgroundCrawlBvid.value = ''
    }
  }

  function isContentCrawlTask(task) {
    if (!task || !task.task_type) {
      return false
    }
    return (
      task.task_type === 'crawl_content'
      || task.task_type === 'crawl_all'
      || task.task_type === 'crawl_comments'
      || task.task_type === 'crawl_danmaku'
      || task.task_type === 'crawl_subtitles'
    )
  }

  async function syncBackgroundCrawlStatus(bvid) {
    if (!bvid) {
      return
    }
    if (backgroundCrawling.value && backgroundCrawlBvid.value === bvid) {
      return
    }

    const authStore = useAuthStore(pinia)
    const token = authStore.token
    if (!token) {
      return
    }

    try {
      const result = await getTasks(token, {
        bvid,
        status: 'running',
        limit: 10,
      })
      if (currentBvid !== bvid) {
        return
      }
      if (result && Array.isArray(result.items)) {
        for (const task of result.items) {
          if (isContentCrawlTask(task)) {
            startBackgroundPolling(bvid)
            return
          }
        }
      }
    } catch {
      // 状态同步失败不影响当前已加载的数据展示。
    }
  }

  function startBackgroundPolling(bvid) {
    stopBackgroundPolling(false)
    backgroundCrawling.value = true
    backgroundCrawlBvid.value = bvid

    const authStore = useAuthStore(pinia)
    const token = authStore.token
    if (!token) {
      return
    }

    const schedulePoll = (delayMs) => {
      backgroundPollTimer = setTimeout(async () => {
        backgroundPollTimer = null
        if (!backgroundCrawling.value || backgroundCrawlBvid.value !== bvid) {
          return
        }

        const controller = new AbortController()
        backgroundPollController = controller

        try {
          const result = await getTasks(token, {
            bvid,
            status: 'running',
            limit: 10,
            signal: controller.signal,
          })
          if (backgroundPollController !== controller) {
            return
          }
          backgroundPollController = null

          let stillRunning = false
          if (result && Array.isArray(result.items)) {
            for (const task of result.items) {
              if (isContentCrawlTask(task)) {
                stillRunning = true
                break
              }
            }
          }

          if (stillRunning) {
            schedulePoll(2000)
            return
          }

          backgroundCrawling.value = false
          backgroundCrawlBvid.value = ''
          notice.value = '评论、弹幕与字幕后台采集已完成'

          // 如果用户此时正停留在评论/弹幕/字幕标签页，采集结束后自动刷新数据。
          if (currentBvid === bvid && currentType && currentType !== 'info' && !loading.value) {
            queryVideo(bvid, currentType, currentOptions)
          }
        } catch {
          if (backgroundPollController === controller) {
            backgroundPollController = null
          }
          if (backgroundCrawling.value && backgroundCrawlBvid.value === bvid) {
            schedulePoll(3000)
          }
        }
      }, delayMs)
    }

    schedulePoll(1500)
  }

  function cancelActiveRequest() {
    if (activeRequest) {
      activeRequest.abort()
      activeRequest = null
    }
  }

  function reset(options = {}) {
    cancelActiveRequest()
    if (!options.keepBackground) {
      stopBackgroundPolling(true)
    }
    loading.value = false
    loadingMore.value = false
    crawling.value = false
    error.value = ''
    notice.value = ''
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
    if (crawling.value) {
      return
    }

    let trimmedBvid = ''
    if (typeof bvidInput === 'string') {
      trimmedBvid = bvidInput.trim()
    }

    const keepBackground = Boolean(
      trimmedBvid
      && backgroundCrawling.value
      && backgroundCrawlBvid.value === trimmedBvid,
    )

    if (options.preserveRecords) {
      // 搜索或筛选时保留当前列表并用遮罩提示加载，避免先清空表格再重建 DOM 引发重排卡顿。
      cancelActiveRequest()
      loadingMore.value = false
      error.value = ''
      notice.value = ''
    } else {
      reset({ keepBackground })
    }

    if (!trimmedBvid) {
      error.value = '请输入视频 BV 号'
      return
    }

    const request = new AbortController()
    activeRequest = request
    loading.value = true

    try {
      let data = null
      let shouldCrawl = false
      const allowCrawl = Boolean(options.crawlIfEmpty)

      try {
        data = await fetchVideoByType(
          trimmedBvid,
          type,
          0,
          request.signal,
          options,
        )
      } catch (fetchErr) {
        if (allowCrawl && type === 'info' && fetchErr.status === 404) {
          shouldCrawl = true
        } else {
          throw fetchErr
        }
      }

      if (activeRequest !== request) {
        return
      }

      if (
        allowCrawl
        && !shouldCrawl
        && type === 'info'
        && isIncompleteVideoInfo(data)
      ) {
        shouldCrawl = true
      }

      if (
        allowCrawl
        && !shouldCrawl
        && type !== 'info'
        && data
        && Array.isArray(data.items)
        && data.items.length === 0
        && !options.keyword
        && !(type === 'danmaku' && options.cid)
      ) {
        shouldCrawl = true
      }

      // 数据库暂无收录时，按需触发对应子类型的采集接口，采集完成后再按统一结构读取。
      if (shouldCrawl) {
        crawling.value = true
        const crawlResp = await crawlVideoByType(trimmedBvid, type, request.signal)
        if (activeRequest !== request) {
          return
        }
        if (crawlResp && crawlResp.background_crawl_started) {
          notice.value = '基础信息已加载，评论、弹幕与字幕正在后台采集中'
          startBackgroundPolling(trimmedBvid)
        }
        data = await fetchVideoByType(
          trimmedBvid,
          type,
          0,
          request.signal,
          options,
        )
        if (activeRequest !== request) {
          return
        }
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

      // 若后台已有该视频的采集任务在跑（例如刚点过详情、或从任务列表发起重采），自动衔接轮询显示加载中。
      if (!backgroundCrawling.value || backgroundCrawlBvid.value !== trimmedBvid) {
        syncBackgroundCrawlStatus(trimmedBvid)
      }
    } catch (err) {
      if (activeRequest !== request || request.signal.aborted) {
        return
      }
      error.value = err.message || '查询失败，请重试'
    } finally {
      if (activeRequest === request) {
        activeRequest = null
        loading.value = false
        loadingMore.value = false
        crawling.value = false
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
    loadingMore.value = true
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
        loadingMore.value = false
      }
    }
  }

  async function stopCrawl(bvidInput) {
    cancelActiveRequest()
    stopBackgroundPolling(true)
    loading.value = false
    loadingMore.value = false
    crawling.value = false
    error.value = ''

    let targetBvid = currentBvid
    if (typeof bvidInput === 'string' && bvidInput.trim()) {
      targetBvid = bvidInput.trim()
    }
    if (targetBvid) {
      try {
        await stopVideoCrawl(targetBvid)
      } catch {
        // 停止接口失败时不阻塞前端恢复可操作状态。
      }
    }
  }

  onBeforeUnmount(() => {
    reset()
  })

  return {
    video,
    records,
    loading,
    loadingMore,
    crawling,
    backgroundCrawling,
    backgroundCrawlBvid,
    error,
    notice,
    queried,
    hasMore,
    availableCids,
    reset,
    queryVideo,
    loadMore,
    stopCrawl,
  }
}
