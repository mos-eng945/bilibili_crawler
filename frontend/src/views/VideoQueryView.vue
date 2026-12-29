<script setup>
import { computed, onActivated, onBeforeUnmount, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ArrowLeft, Search, Square } from '@lucide/vue'
import BvidLink from '@/components/BvidLink.vue'
import CommentImageCell from '@/components/CommentImageCell.vue'
import DataTable from '@/components/DataTable.vue'
import UpMidLink from '@/components/UpMidLink.vue'
import VideoCoverThumbnail from '@/components/VideoCoverThumbnail.vue'
import { VIDEO_FIELD_LABELS } from '@/config/videoFields'
import { VIDEO_TYPES, RESOURCE_FIELDS } from '@/config/videoResources'
import { useVideoQuery } from '@/composables/useVideoQuery'
import { useAuthStore, useOverviewStore } from '@/stores'
import { formatDuration } from '@/utils/timeFormat'

const selectedType = ref('info')
const searchQuery = ref('')
const activeBvid = ref('')
const subtitleLanguageFilter = ref('')
const subtitleCidFilter = ref('')
const danmakuCidFilter = ref('')
const danmakuSortBy = ref('time')
const tableKeyword = ref('')
const switchingType = ref(false)
let switchTypeFrameId = null
const route = useRoute()
const router = useRouter()
const authStore = useAuthStore()
const overviewStore = useOverviewStore()

const backTarget = computed(() => {
  if (overviewStore.selectedCategory === 'search') {
    return {
      label: '返回推荐',
      to: { path: '/overview', query: { type: 'search' } },
    }
  }
  if (overviewStore.selectedCategory === 'up') {
    return {
      label: '返回 UP 主',
      to: { path: '/overview', query: { type: 'up' } },
    }
  }
  return {
    label: '返回全部',
    to: { path: '/overview', query: { type: 'all' } },
  }
})

const {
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
} = useVideoQuery()

const isBackgroundCrawlingForActive = computed(() => {
  return Boolean(
    backgroundCrawling.value
    && activeBvid.value
    && backgroundCrawlBvid.value === activeBvid.value,
  )
})

const isTableLoading = computed(() => {
  if (switchingType.value) {
    return true
  }
  if (loading.value && !loadingMore.value) {
    return true
  }
  if (!isVideoInfo.value && isBackgroundCrawlingForActive.value && rows.value.length === 0) {
    return true
  }
  return false
})

const isVideoInfo = computed(() => selectedType.value === 'info')
const isSubtitles = computed(() => selectedType.value === 'subtitles')
const isDanmaku = computed(() => selectedType.value === 'danmaku')
const isRemoteSearchable = computed(() => {
  return selectedType.value === 'comments' || selectedType.value === 'danmaku'
})

const typeLabel = computed(() => {
  for (const item of VIDEO_TYPES) {
    if (item.id === selectedType.value) {
      return item.label
    }
  }
  return ''
})

const searchPlaceholder = computed(() => {
  return '输入 BV 号查询' + typeLabel.value
})

const emptyText = computed(() => {
  if (queried.value) {
    return '该视频暂无已收录的' + typeLabel.value
  }
  return '输入 BV 号后查询' + typeLabel.value
})

const columns = computed(() => {
  if (isVideoInfo.value) {
    return [
      { key: 'field', label: '字段', width: '120px' },
      { key: 'value', label: '内容' },
    ]
  }

  const fieldLabels = RESOURCE_FIELDS[selectedType.value] || {}
  return buildResourceColumns(records.value, fieldLabels)
})

const subtitleLanguageOptions = computed(() => {
  const options = new Map()
  for (const record of records.value) {
    const language = String(record.language || '')
    if (!language || options.has(language)) {
      continue
    }
    const languageName = String(record.language_name || '').trim()
    let label = languageName || language
    if (languageName && languageName !== language) {
      label = `${languageName}（${language}）`
    }
    options.set(language, label)
  }
  return [...options.entries()]
    .map(([value, label]) => ({ value, label }))
    .sort((left, right) => left.label.localeCompare(right.label, 'zh-CN'))
})

const subtitleCidOptions = computed(() => {
  const options = new Map()
  for (const record of records.value) {
    if (record.cid === null || record.cid === undefined || record.cid === '') {
      continue
    }
    const cid = String(record.cid)
    if (options.has(cid)) {
      continue
    }
    let label = `CID ${cid}`
    if (record.page !== null && record.page !== undefined && record.page !== '') {
      label = `P${record.page} · CID ${cid}`
    }
    options.set(cid, label)
  }
  return [...options.entries()]
    .map(([value, label]) => ({ value, label }))
    .sort((left, right) => Number(left.value) - Number(right.value))
})

const hasSubtitleFilter = computed(() => {
  return Boolean(subtitleLanguageFilter.value || subtitleCidFilter.value)
})

const danmakuCidOptions = computed(() => {
  return availableCids.value.map((cid) => {
    const value = String(cid)
    let label = 'CID 未知'
    if (Number(cid) > 0) {
      label = `CID ${value}`
    }
    return {
      value,
      label,
    }
  })
})

const rows = computed(() => {
  if (!isVideoInfo.value) {
    return records.value
      .filter((record) => {
        if (!isSubtitles.value) {
          return true
        }
        if (
          subtitleLanguageFilter.value
          && String(record.language || '') !== subtitleLanguageFilter.value
        ) {
          return false
        }
        if (
          subtitleCidFilter.value
          && String(record.cid ?? '') !== subtitleCidFilter.value
        ) {
          return false
        }
        return true
      })
      .map((record) => {
        const formatted = { ...record }
        for (const field of ['start_time', 'end_time']) {
          if (field in formatted) {
            formatted[field] = formatDuration(formatted[field])
          }
        }
        return formatted
      })
  }

  if (!video.value) {
    return []
  }

  // 视频信息按“字段 / 内容”逐行展示；其他类型直接展示记录数组。
  const fieldRows = []
  for (const [key, value] of Object.entries(video.value)) {
    const label = VIDEO_FIELD_LABELS[key] || key
    let displayValue = value
    if (key === 'duration_seconds') {
      displayValue = formatDuration(value)
    }
    fieldRows.push({
      key,
      field: label,
      value: displayValue,
    })
  }

  return fieldRows
})

// 根据返回记录中的字段生成表格列定义。
function buildResourceColumns(resourceRecords, fieldLabels) {
  const recordFields = new Set()

  for (const record of resourceRecords) {
    for (const field of Object.keys(record)) {
      recordFields.add(field)
    }
  }

  // 没有记录时展示默认表头，方便用户了解当前数据类型包含哪些列。
  if (recordFields.size === 0) {
    const defaultColumns = []
    for (const [key, label] of Object.entries(fieldLabels)) {
      defaultColumns.push({ key, label })
    }
    return defaultColumns
  }

  const resourceColumns = []

  // 已知字段按配置顺序排列，只展示接口实际返回的字段。
  for (const [key, label] of Object.entries(fieldLabels)) {
    if (recordFields.has(key)) {
      resourceColumns.push({
        key,
        label: label || key,
      })
    }
  }

  // 后端新增但前端尚未配置的字段追加在末尾，直接显示原字段名。
  for (const key of recordFields) {
    if (!(key in fieldLabels)) {
      resourceColumns.push({
        key,
        label: key,
      })
    }
  }

  return resourceColumns
}

function formatInfoValue(value) {
  if (value === null || value === undefined || value === '') {
    return '—'
  }
  if (Array.isArray(value)) {
    return value.join('、')
  }
  if (typeof value === 'object') {
    return JSON.stringify(value)
  }
  return String(value)
}

function resetSubtitleFilters() {
  subtitleLanguageFilter.value = ''
  subtitleCidFilter.value = ''
}

function resetDanmakuFilters() {
  danmakuCidFilter.value = ''
  danmakuSortBy.value = 'time'
}

function resetTableKeyword() {
  tableKeyword.value = ''
}

function buildQueryOptions(type) {
  const keyword = tableKeyword.value.trim() || undefined
  if (type === 'comments') {
    return { keyword }
  }
  if (type === 'danmaku') {
    return {
      cid: danmakuCidFilter.value || undefined,
      sortBy: danmakuSortBy.value,
      keyword,
    }
  }
  return {}
}

function cancelPendingTypeSwitch() {
  if (switchTypeFrameId !== null) {
    window.cancelAnimationFrame(switchTypeFrameId)
    switchTypeFrameId = null
  }
  switchingType.value = false
}

// 切换标签时先绘制一帧加载转圈，再执行数据清空与请求，缓解大表切换时的卡顿感。
function selectVideoType(nextTypeId) {
  if (nextTypeId === selectedType.value) {
    return
  }
  cancelPendingTypeSwitch()
  switchingType.value = true
  switchTypeFrameId = window.requestAnimationFrame(() => {
    switchTypeFrameId = null
    selectedType.value = nextTypeId
    switchingType.value = false
  })
}

function handleRemoteSearch(nextKeyword) {
  tableKeyword.value = nextKeyword
  if (!activeBvid.value || !isRemoteSearchable.value) {
    return
  }
  queryVideo(
    activeBvid.value,
    selectedType.value,
    {
      ...buildQueryOptions(selectedType.value),
      preserveRecords: true,
    },
  )
}

function getCurrentUsername() {
  if (authStore.currentUser && authStore.currentUser.username) {
    return authStore.currentUser.username
  }
  return ''
}

const searchButtonText = computed(() => {
  if (crawling.value) {
    return '采集中…'
  }
  if (loading.value && !loadingMore.value) {
    return '查询中…'
  }
  return '查询'
})

function handleStopCrawl() {
  return stopCrawl(searchQuery.value)
}

function searchVideo() {
  const trimmedBvid = searchQuery.value.trim()
  if (trimmedBvid) {
    if (trimmedBvid !== activeBvid.value) {
      resetDanmakuFilters()
      resetTableKeyword()
    }
    activeBvid.value = trimmedBvid
    if (route.query.bvid !== trimmedBvid) {
      skipNextRouteBvidWatch = true
      router.replace({ path: '/video', query: { bvid: trimmedBvid } }).catch(() => {
        skipNextRouteBvidWatch = false
      })
    }
  }
  return queryVideo(
    searchQuery.value,
    selectedType.value,
    {
      ...buildQueryOptions(selectedType.value),
      crawlIfEmpty: true,
    },
  )
}

let skipNextTypeWatch = false
let skipNextRouteBvidWatch = false

function reloadDanmaku() {
  if (activeBvid.value) {
    return queryVideo(
      activeBvid.value,
      'danmaku',
      {
        ...buildQueryOptions('danmaku'),
        preserveRecords: true,
      },
    )
  }
  return Promise.resolve()
}

function resetToVideoInfoTab() {
  if (selectedType.value !== 'info') {
    skipNextTypeWatch = true
    selectedType.value = 'info'
  }
}

// 切换数据类型时清空上一次的查询结果和游标；若已查询过 BV 号，自动同步拉取新类型数据。
watch(selectedType, () => {
  resetSubtitleFilters()
  resetDanmakuFilters()
  resetTableKeyword()
  if (skipNextTypeWatch) {
    skipNextTypeWatch = false
    return
  }

  const targetBvid = searchQuery.value.trim() || activeBvid.value
  const keepBackground = Boolean(
    targetBvid
    && backgroundCrawling.value
    && backgroundCrawlBvid.value === targetBvid,
  )
  reset({ keepBackground })
  if (targetBvid && activeBvid.value) {
    searchQuery.value = targetBvid
    activeBvid.value = targetBvid
    queryVideo(
      targetBvid,
      selectedType.value,
      buildQueryOptions(selectedType.value),
    )
  }
})

// 从视频列表或分析页跳转过来时，默认切回“视频信息”并自动查询地址栏携带的 BV 号。
watch(() => route.query.bvid, (bvid) => {
  if (route.path !== '/video') {
    return
  }
  if (skipNextRouteBvidWatch) {
    skipNextRouteBvidWatch = false
    return
  }

  let trimmedBvid = ''
  if (typeof bvid === 'string') {
    trimmedBvid = bvid.trim()
  }

  if (
    trimmedBvid
    && trimmedBvid === activeBvid.value
    && selectedType.value === 'info'
    && (queried.value || loading.value)
  ) {
    return
  }

  resetToVideoInfoTab()
  reset()
  resetSubtitleFilters()
  resetDanmakuFilters()
  resetTableKeyword()
  activeBvid.value = ''
  if (trimmedBvid) {
    searchQuery.value = trimmedBvid
    activeBvid.value = trimmedBvid
    queryVideo(trimmedBvid, 'info', { crawlIfEmpty: true })
  }
}, { immediate: true })

function handleReachBottom() {
  if (isVideoInfo.value || !hasMore.value || loading.value || error.value) {
    return
  }
  loadMore()
}

// KeepAlive 激活时，若带着 BV 号重新进入视频页且停留在其他子标签，默认回到“视频信息”。
onActivated(() => {
  let trimmedBvid = ''
  if (typeof route.query.bvid === 'string') {
    trimmedBvid = route.query.bvid.trim()
  }

  if (trimmedBvid && (trimmedBvid !== activeBvid.value || selectedType.value !== 'info')) {
    resetToVideoInfoTab()
    reset()
    resetSubtitleFilters()
    resetDanmakuFilters()
    resetTableKeyword()
    searchQuery.value = trimmedBvid
    activeBvid.value = trimmedBvid
    queryVideo(trimmedBvid, 'info', { crawlIfEmpty: true })
  }
})
onBeforeUnmount(() => {
  cancelPendingTypeSwitch()
})
</script>

<template>
  <section class="overview" aria-labelledby="video-query-title">
    <header class="overview-header section-toolbar">
      <h1 id="video-query-title">视频查询</h1>
      <RouterLink class="page-back" :to="backTarget.to">
        <ArrowLeft :size="15" aria-hidden="true" />
        <span>{{ backTarget.label }}</span>
      </RouterLink>
    </header>

    <div class="overview-toolbar">
      <nav class="category-tabs" aria-label="视频数据类型">
        <button
          v-for="type in VIDEO_TYPES"
          :key="type.id"
          type="button"
          :class="{ 'is-active': selectedType === type.id }"
          :aria-pressed="selectedType === type.id"
          @click="selectVideoType(type.id)"
        >
          {{ type.label }}
        </button>
      </nav>

      <div class="video-query-actions">
        <form class="data-search" role="search" @submit.prevent="searchVideo">
          <Search :size="16" aria-hidden="true" />
          <label class="sr-only" for="video-query-search">{{ searchPlaceholder }}</label>
          <input
            id="video-query-search"
            v-model="searchQuery"
            type="search"
            :placeholder="searchPlaceholder"
            :disabled="loading"
          />
          <button type="submit" :disabled="loading">
            {{ searchButtonText }}
          </button>
        </form>
        <button
          v-if="crawling || isBackgroundCrawlingForActive"
          type="button"
          class="query-button query-button--danger"
          @click="handleStopCrawl"
        >
          <Square :size="14" aria-hidden="true" />
          <span>停止采集</span>
        </button>
      </div>
    </div>

    <div
      v-if="isSubtitles && records.length > 0"
      class="overview-toolbar query-controls"
      aria-label="字幕分类筛选"
    >
      <label for="subtitle-language">语言</label>
      <select id="subtitle-language" v-model="subtitleLanguageFilter">
        <option value="">全部语言</option>
        <option
          v-for="option in subtitleLanguageOptions"
          :key="option.value"
          :value="option.value"
        >
          {{ option.label }}
        </option>
      </select>

      <label for="subtitle-cid">分 P CID</label>
      <select id="subtitle-cid" v-model="subtitleCidFilter">
        <option value="">全部分 P CID</option>
        <option
          v-for="option in subtitleCidOptions"
          :key="option.value"
          :value="option.value"
        >
          {{ option.label }}
        </option>
      </select>
    </div>

    <div
      v-if="isDanmaku && queried && availableCids.length > 0"
      class="overview-toolbar query-controls"
      aria-label="弹幕分类和排序"
    >
      <label for="danmaku-cid">分 P CID</label>
      <select
        id="danmaku-cid"
        v-model="danmakuCidFilter"
        :disabled="loading"
        @change="reloadDanmaku"
      >
        <option value="">全部分 P CID</option>
        <option
          v-for="option in danmakuCidOptions"
          :key="option.value"
          :value="option.value"
        >
          {{ option.label }}
        </option>
      </select>

      <label for="danmaku-sort">排序</label>
      <select
        id="danmaku-sort"
        v-model="danmakuSortBy"
        :disabled="loading"
        @change="reloadDanmaku"
      >
        <option value="time">按时间（默认）</option>
        <option value="weight">按权重（高到低）</option>
      </select>
    </div>

    <p v-if="error" class="query-error" role="alert">{{ error }}</p>
    <p v-if="notice" class="query-note" role="status">{{ notice }}</p>
    <DataTable
      :columns="columns"
      :rows="rows"
      :loading="isTableLoading"
      :loading-more="loadingMore"
      :empty-text="emptyText"
      :show-row-numbers="!isVideoInfo"
      :searchable="!isVideoInfo"
      :remote-search="isRemoteSearchable"
      :search-keyword="tableKeyword"
      :fixed-layout="isVideoInfo"
      @reach-bottom="handleReachBottom"
      @search="handleRemoteSearch"
    >
      <template #cell-bvid="{ value }">
        <BvidLink :bvid="value" />
      </template>
      <template #cell-mid="{ value }">
        <UpMidLink :mid="value" />
      </template>
      <template #cell-image_urls="{ row, value }">
        <CommentImageCell :urls="value" :author="row.user_name" />
      </template>
      <template #cell-value="{ row, value }">
        <BvidLink v-if="row.key === 'bvid'" :bvid="value" />
        <UpMidLink v-else-if="row.key === 'mid'" :mid="value" />
        <VideoCoverThumbnail
          v-else-if="row.key === 'cover_url'"
          :src="value"
          :title="(video && video.title) || '视频封面'"
        />
        <template v-else>{{ formatInfoValue(value) }}</template>
      </template>
    </DataTable>
    <footer v-if="queried && !isVideoInfo" class="result-footer">
      <span role="status">
        <template v-if="isSubtitles && hasSubtitleFilter">
          当前筛选 {{ rows.length }} / 已加载 {{ records.length }} 条
        </template>
        <template v-else>已加载 {{ records.length }} 条</template>
      </span>
    </footer>
  </section>
</template>

<style scoped>
.video-query-actions {
  display: flex;
  flex: 1 1 320px;
  flex-wrap: wrap;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
  min-width: 0;
}

.video-query-actions .data-search {
  flex: 1 1 320px;
  min-width: 280px;
  max-width: 420px;
}

@media (max-width: 760px) {
  .video-query-actions {
    width: 100%;
    justify-content: flex-start;
  }

  .video-query-actions .data-search {
    min-width: 0;
    max-width: none;
  }
}
</style>
