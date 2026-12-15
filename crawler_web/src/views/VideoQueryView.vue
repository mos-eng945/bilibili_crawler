<script setup>
import { computed, onActivated, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ArrowLeft, Search } from '@lucide/vue'
import BvidLink from '@/components/BvidLink.vue'
import DataTable from '@/components/DataTable.vue'
import VideoCoverThumbnail from '@/components/VideoCoverThumbnail.vue'
import { VIDEO_FIELD_LABELS } from '@/config/videoFields'
import { VIDEO_TYPES, RESOURCE_FIELDS } from '@/config/videoResources'
import { useVideoQuery } from '@/composables/useVideoQuery'
import { useAuthStore, useOverviewStore } from '@/stores'
import { recordLocalSearchAction } from '@/utils/searchHistoryTime'

const selectedType = ref('info')
const searchQuery = ref('')
const activeBvid = ref('')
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
  error,
  queried,
  hasMore,
  reset,
  queryVideo,
  loadMore,
} = useVideoQuery()

const isVideoInfo = computed(() => selectedType.value === 'info')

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

const rows = computed(() => {
  if (!isVideoInfo.value) {
    return records.value
  }

  if (!video.value) {
    return []
  }

  // 视频信息按“字段 / 内容”逐行展示；其他类型直接展示记录数组。
  const fieldRows = []
  for (const [key, value] of Object.entries(video.value)) {
    const label = VIDEO_FIELD_LABELS[key] || key
    fieldRows.push({
      key,
      field: label,
      value,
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

function getCurrentUsername() {
  if (authStore.currentUser && authStore.currentUser.username) {
    return authStore.currentUser.username
  }
  return ''
}

function searchVideo() {
  const trimmedBvid = searchQuery.value.trim()
  if (trimmedBvid) {
    activeBvid.value = trimmedBvid
    recordLocalSearchAction(getCurrentUsername(), trimmedBvid, '视频查询')
    if (route.query.bvid !== trimmedBvid) {
      router.replace({ path: '/video', query: { bvid: trimmedBvid } })
    }
  }
  return queryVideo(searchQuery.value, selectedType.value)
}

let skipNextTypeWatch = false

function resetToVideoInfoTab() {
  if (selectedType.value !== 'info') {
    skipNextTypeWatch = true
    selectedType.value = 'info'
  }
}

// 切换数据类型时清空上一次的查询结果和游标；若已查询过 BV 号，自动同步拉取新类型数据。
watch(selectedType, () => {
  if (skipNextTypeWatch) {
    skipNextTypeWatch = false
    return
  }

  reset()
  const targetBvid = searchQuery.value.trim() || activeBvid.value
  if (targetBvid && activeBvid.value) {
    searchQuery.value = targetBvid
    activeBvid.value = targetBvid
    queryVideo(targetBvid, selectedType.value)
  }
})

// 从视频列表或分析页跳转过来时，默认切回“视频信息”并自动查询地址栏携带的 BV 号。
watch(() => route.query.bvid, (bvid) => {
  if (route.path !== '/video') {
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
  activeBvid.value = ''
  if (trimmedBvid) {
    searchQuery.value = trimmedBvid
    activeBvid.value = trimmedBvid
    recordLocalSearchAction(getCurrentUsername(), trimmedBvid, '视频查询')
    queryVideo(trimmedBvid, 'info')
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
    searchQuery.value = trimmedBvid
    activeBvid.value = trimmedBvid
    recordLocalSearchAction(getCurrentUsername(), trimmedBvid, '视频查询')
    queryVideo(trimmedBvid, 'info')
  }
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
          @click="selectedType = type.id"
        >
          {{ type.label }}
        </button>
      </nav>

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
          查询
        </button>
      </form>
    </div>

    <p v-if="error" class="query-error" role="alert">{{ error }}</p>
    <DataTable
      :columns="columns"
      :rows="rows"
      :loading="loading && rows.length === 0"
      :empty-text="emptyText"
      :show-row-numbers="!isVideoInfo"
      :fixed-layout="isVideoInfo"
      @reach-bottom="handleReachBottom"
    >
      <template #cell-bvid="{ value }">
        <BvidLink :bvid="value" />
      </template>
      <template #cell-value="{ row, value }">
        <BvidLink v-if="row.key === 'bvid'" :bvid="value" />
        <VideoCoverThumbnail
          v-else-if="row.key === 'cover_url'"
          :src="value"
          :title="(video && video.title) || '视频封面'"
        />
        <template v-else>{{ formatInfoValue(value) }}</template>
      </template>
    </DataTable>
    <footer v-if="queried && !isVideoInfo" class="result-footer">
      <span role="status">已加载 {{ records.length }} 条</span>
    </footer>
  </section>
</template>
