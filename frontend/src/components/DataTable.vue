<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, useId, watch } from 'vue'
import { LoaderCircle, Search, X } from '@lucide/vue'

// 表格只负责展示列、记录和状态，数据请求由页面管理。
const props = defineProps({
  columns: { type: Array, default: () => [] },
  rows: { type: Array, default: () => [] },
  loading: { type: Boolean, default: false },
  loadingMore: { type: Boolean, default: false },
  loadingMoreText: { type: String, default: '正在加载更多…' },
  error: { type: String, default: '' },
  emptyText: { type: String, default: '暂无数据' },
  showRowNumbers: { type: Boolean, default: true },
  fixedLayout: { type: Boolean, default: false },
  virtualThreshold: { type: Number, default: 60 },
  estimatedRowHeight: { type: Number, default: 46 },
  overscan: { type: Number, default: 8 },
  bottomThreshold: { type: Number, default: 180 },
  searchable: { type: Boolean, default: true },
  remoteSearch: { type: Boolean, default: false },
  searchKeyword: { type: String, default: '' },
  searchPlaceholder: { type: String, default: '在当前表格中搜索关键词' },
})

const emit = defineEmits(['reach-bottom', 'search'])

const scrollContainerRef = ref(null)
const headerRowRef = ref(null)
const scrollTop = ref(0)
const viewportHeight = ref(600)
const lockedColumnWidths = ref(null)
const lockedTableWidth = ref(0)
const tableSearchKeyword = ref(props.searchKeyword)
const debouncedSearchKeyword = ref(props.searchKeyword)
const tableSearchInputId = useId()

let searchDebounceTimer = null
let syncingExternalKeyword = false
let isComposing = false

let scrollFrameId = null
let resizeObserver = null
let lastContainerWidth = 0

const columnCount = computed(() => {
  const count = Math.max(props.columns.length, 1)
  if (props.showRowNumbers) {
    return count + 1
  }
  return count
})

const normalizedSearchTokens = computed(() => {
  const trimmed = debouncedSearchKeyword.value.trim().toLowerCase()
  if (!trimmed) {
    return []
  }

  const rawTokens = trimmed.split(/\s+/)
  const tokens = []
  for (const token of rawTokens) {
    if (token) {
      tokens.push(token)
    }
  }
  return tokens
})

const isFiltering = computed(() => {
  return !props.remoteSearch && normalizedSearchTokens.value.length > 0
})

const hasActiveSearchText = computed(() => {
  return debouncedSearchKeyword.value.trim().length > 0
})

function stringifyFieldValue(value) {
  if (value === null || value === undefined || value === '') {
    return ''
  }
  if (Array.isArray(value)) {
    return value.join(' ')
  }
  if (typeof value === 'object') {
    return JSON.stringify(value)
  }
  return String(value)
}

// 预构建每行的规范化搜索文本索引，仅在本地搜索且数据源或列结构变更时计算一次。
const indexedRowTexts = computed(() => {
  if (!props.searchable || props.remoteSearch) {
    return []
  }

  const searchableKeys = []
  for (const column of props.columns) {
    if (column.key !== 'actions') {
      searchableKeys.push(column.key)
    }
  }

  const texts = new Array(props.rows.length)
  for (let rowIndex = 0; rowIndex < props.rows.length; rowIndex += 1) {
    const row = props.rows[rowIndex]
    if (!row || typeof row !== 'object') {
      texts[rowIndex] = ''
      continue
    }

    const parts = []
    for (const key of searchableKeys) {
      const text = stringifyFieldValue(row[key])
      if (text) {
        parts.push(text)
      }
    }

    if (row.detail && typeof row.detail === 'object') {
      parts.push(stringifyFieldValue(row.detail))
    }

    texts[rowIndex] = parts.join(' ').toLowerCase()
  }

  return texts
})

const filteredRows = computed(() => {
  if (!props.searchable || props.remoteSearch || !isFiltering.value) {
    return props.rows
  }

  const tokens = normalizedSearchTokens.value
  const texts = indexedRowTexts.value
  const matched = []

  for (let index = 0; index < props.rows.length; index += 1) {
    const haystack = texts[index] || ''
    let allMatched = true
    for (const token of tokens) {
      if (!haystack.includes(token)) {
        allMatched = false
        break
      }
    }
    if (allMatched) {
      matched.push(props.rows[index])
    }
  }

  return matched
})

function resetScrollPosition() {
  scrollTop.value = 0
  if (scrollContainerRef.value) {
    scrollContainerRef.value.scrollTop = 0
  }
}

function applySearchKeyword(rawValue, immediate = false) {
  if (searchDebounceTimer !== null) {
    window.clearTimeout(searchDebounceTimer)
    searchDebounceTimer = null
  }

  const trimmed = rawValue.trim()

  if (props.remoteSearch) {
    if (immediate) {
      debouncedSearchKeyword.value = trimmed
      resetScrollPosition()
      emit('search', trimmed)
      return
    }

    let delayMs = 200
    if (trimmed) {
      delayMs = 400
    }
    searchDebounceTimer = window.setTimeout(() => {
      searchDebounceTimer = null
      debouncedSearchKeyword.value = trimmed
      resetScrollPosition()
      emit('search', trimmed)
    }, delayMs)
    return
  }

  if (immediate || !trimmed) {
    debouncedSearchKeyword.value = rawValue
    resetScrollPosition()
    return
  }

  searchDebounceTimer = window.setTimeout(() => {
    searchDebounceTimer = null
    debouncedSearchKeyword.value = rawValue
    resetScrollPosition()
  }, 180)
}

function handleCompositionStart() {
  isComposing = true
}

function handleCompositionEnd() {
  isComposing = false
  applySearchKeyword(tableSearchKeyword.value, false)
}

function handleSearchEnter() {
  if (isComposing) {
    return
  }
  applySearchKeyword(tableSearchKeyword.value, true)
}

function clearTableSearch() {
  if (searchDebounceTimer !== null) {
    window.clearTimeout(searchDebounceTimer)
    searchDebounceTimer = null
  }
  const hadText = tableSearchKeyword.value.trim().length > 0 || debouncedSearchKeyword.value.trim().length > 0
  syncingExternalKeyword = true
  tableSearchKeyword.value = ''
  debouncedSearchKeyword.value = ''
  nextTick(() => {
    syncingExternalKeyword = false
  })
  resetScrollPosition()
  if (props.remoteSearch && hadText) {
    emit('search', '')
  }
}

const statusText = computed(() => {
  if (props.loading) {
    return '加载中…'
  }
  if (hasActiveSearchText.value && (props.remoteSearch || props.rows.length > 0)) {
    return `未找到包含“${tableSearchKeyword.value.trim()}”的记录`
  }
  return props.emptyText
})

// 数据量超过阈值时自动启用虚拟滚动，仅渲染可视区域附近的行以降低 DOM 数量。
const isVirtual = computed(() => {
  return filteredRows.value.length > props.virtualThreshold
})

const visibleRange = computed(() => {
  const total = filteredRows.value.length
  if (!isVirtual.value) {
    return {
      start: 0,
      end: total,
      topHeight: 0,
      bottomHeight: 0,
    }
  }

  const rowHeight = Math.max(props.estimatedRowHeight, 24)
  const rawStart = Math.floor(scrollTop.value / rowHeight) - props.overscan
  const start = Math.max(0, rawStart)
  const visibleCount = Math.ceil(viewportHeight.value / rowHeight) + props.overscan * 2
  const end = Math.min(total, start + visibleCount)

  return {
    start,
    end,
    topHeight: start * rowHeight,
    bottomHeight: (total - end) * rowHeight,
  }
})

const visibleRows = computed(() => {
  const { start, end } = visibleRange.value
  const slice = []
  for (let index = start; index < end; index += 1) {
    slice.push({
      row: filteredRows.value[index],
      index,
    })
  }
  return slice
})

const columnSignature = computed(() => {
  const keys = []
  for (const column of props.columns) {
    keys.push(column.key)
  }
  return `${props.fixedLayout}:${props.showRowNumbers}:${keys.join(',')}`
})

const isColumnWidthLocked = computed(() => {
  return !props.fixedLayout && lockedColumnWidths.value !== null && lockedTableWidth.value > 0
})

const tableStyle = computed(() => {
  if (!isColumnWidthLocked.value) {
    return undefined
  }
  return {
    width: `${lockedTableWidth.value}px`,
  }
})

function getColumnStyle(column) {
  if (isColumnWidthLocked.value) {
    const measuredWidth = lockedColumnWidths.value[column.key]
    if (typeof measuredWidth === 'number' && measuredWidth > 0) {
      return { width: `${measuredWidth}px` }
    }
  }
  if (column.width) {
    return { width: column.width }
  }
  return undefined
}

function clearLockedColumns() {
  lockedColumnWidths.value = null
  lockedTableWidth.value = 0
}

// 首批数据渲染后锁定各列宽度，避免虚拟滚动切换可见行时表头左右抖动。
function measureAndLockColumns() {
  if (props.fixedLayout || props.rows.length === 0 || props.columns.length === 0) {
    return
  }
  const headerRow = headerRowRef.value
  if (!headerRow) {
    return
  }

  const cells = headerRow.children
  let offset = 0
  let totalWidth = 0
  if (props.showRowNumbers) {
    offset = 1
    if (cells.length > 0) {
      totalWidth += Math.ceil(cells[0].getBoundingClientRect().width)
    }
  }

  const nextWidths = {}
  for (let index = 0; index < props.columns.length; index += 1) {
    const cell = cells[index + offset]
    if (!cell) {
      continue
    }
    const width = Math.ceil(cell.getBoundingClientRect().width)
    if (width > 0) {
      nextWidths[props.columns[index].key] = width
      totalWidth += width
    }
  }

  if (Object.keys(nextWidths).length === props.columns.length && totalWidth > 0) {
    lockedColumnWidths.value = nextWidths
    lockedTableWidth.value = totalWidth
  }
}

function scheduleColumnLock() {
  if (props.fixedLayout || props.rows.length === 0 || props.columns.length === 0) {
    return
  }
  nextTick(() => {
    measureAndLockColumns()
  })
}

function updateViewportHeight() {
  const container = scrollContainerRef.value
  if (!container) {
    return
  }
  if (container.clientHeight > 0) {
    viewportHeight.value = container.clientHeight
  }
  // 仅当容器横向宽度变化（例如调整窗口、侧栏或页面重新显示）时测算列宽，纵向滚动不触发。
  if (container.clientWidth > 0 && container.clientWidth !== lastContainerWidth) {
    const hadPreviousWidth = lastContainerWidth > 0
    lastContainerWidth = container.clientWidth
    if (hadPreviousWidth && isColumnWidthLocked.value) {
      clearLockedColumns()
      scheduleColumnLock()
    } else if (!props.fixedLayout && props.rows.length > 0 && !isColumnWidthLocked.value) {
      scheduleColumnLock()
    }
  }
}

function checkReachBottom() {
  const container = scrollContainerRef.value
  if (
    !container
    || props.rows.length === 0
    || props.loading
    || props.loadingMore
    || isFiltering.value
  ) {
    return
  }

  const remaining = container.scrollHeight - container.scrollTop - container.clientHeight
  if (remaining <= props.bottomThreshold) {
    emit('reach-bottom')
  }
}

function handleScroll() {
  if (scrollFrameId !== null) {
    return
  }

  // 按刷新帧合并滚动事件，兼顾虚拟滚动位置更新与触底加载检测。
  scrollFrameId = window.requestAnimationFrame(() => {
    scrollFrameId = null
    if (!scrollContainerRef.value) {
      return
    }
    if (isVirtual.value) {
      scrollTop.value = scrollContainerRef.value.scrollTop
    }
    checkReachBottom()
  })
}

watch(
  () => props.searchKeyword,
  (nextKeyword) => {
    let normalized = ''
    if (typeof nextKeyword === 'string') {
      normalized = nextKeyword
    }
    if (normalized === tableSearchKeyword.value) {
      return
    }
    if (searchDebounceTimer !== null) {
      window.clearTimeout(searchDebounceTimer)
      searchDebounceTimer = null
    }
    syncingExternalKeyword = true
    tableSearchKeyword.value = normalized
    debouncedSearchKeyword.value = normalized
    nextTick(() => {
      syncingExternalKeyword = false
    })
  },
)

watch(
  [columnSignature, () => props.rows.length > 0],
  ([nextSignature, hasRows], [prevSignature]) => {
    if (nextSignature !== prevSignature && !props.remoteSearch) {
      clearTableSearch()
    }
    if (!hasRows || nextSignature !== prevSignature) {
      clearLockedColumns()
    }
    if (hasRows && !lockedColumnWidths.value) {
      scheduleColumnLock()
    }
  },
  { immediate: true },
)

watch(tableSearchKeyword, (nextValue) => {
  if (syncingExternalKeyword || isComposing) {
    return
  }
  applySearchKeyword(nextValue, false)
})

// 数据量跨过阈值启用虚拟滚动时，立即同步当前滚动位置，避免可视区域跳回顶部造成卡顿。
watch(isVirtual, (enabled) => {
  if (enabled && scrollContainerRef.value) {
    scrollTop.value = scrollContainerRef.value.scrollTop
  }
})

watch(
  () => props.rows.length,
  (nextLength, prevLength) => {
    // 数据被清空或切换为更少条数时重置滚动位置；追加翻页时保留当前位置。
    if (nextLength === 0 || (typeof prevLength === 'number' && nextLength < prevLength)) {
      scrollTop.value = 0
      if (scrollContainerRef.value) {
        scrollContainerRef.value.scrollTop = 0
      }
    }

    // 大屏下若首批数据尚未撑满可视区域，自动通知父组件继续补齐，避免无法滚动触发。
    if (nextLength > 0) {
      nextTick(() => {
        const container = scrollContainerRef.value
        if (container && container.scrollHeight <= container.clientHeight + props.bottomThreshold) {
          checkReachBottom()
        }
      })
    }
  },
)

onMounted(() => {
  updateViewportHeight()
  if (props.rows.length > 0 && !lockedColumnWidths.value) {
    scheduleColumnLock()
  }
  if (typeof ResizeObserver !== 'undefined' && scrollContainerRef.value) {
    resizeObserver = new ResizeObserver(() => {
      updateViewportHeight()
    })
    resizeObserver.observe(scrollContainerRef.value)
  }
})

onBeforeUnmount(() => {
  if (searchDebounceTimer !== null) {
    window.clearTimeout(searchDebounceTimer)
    searchDebounceTimer = null
  }
  if (scrollFrameId !== null) {
    window.cancelAnimationFrame(scrollFrameId)
    scrollFrameId = null
  }
  if (resizeObserver) {
    resizeObserver.disconnect()
    resizeObserver = null
  }
})

function formatValue(value) {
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
</script>

<template>
  <div class="data-table-shell" :class="{ 'is-loading': loading }" :aria-busy="loading || loadingMore">
    <div v-if="loading" class="data-table-progress" aria-hidden="true"></div>

    <div v-if="searchable" class="data-table-toolbar" role="search">
      <div class="data-table-search">
        <Search :size="15" aria-hidden="true" />
        <label class="sr-only" :for="tableSearchInputId">{{ searchPlaceholder }}</label>
        <input
          :id="tableSearchInputId"
          v-model="tableSearchKeyword"
          type="search"
          :placeholder="searchPlaceholder"
          :disabled="!remoteSearch && loading && rows.length === 0"
          @compositionstart="handleCompositionStart"
          @compositionend="handleCompositionEnd"
          @keydown.enter.prevent="handleSearchEnter"
        />
        <button
          v-if="tableSearchKeyword"
          type="button"
          class="data-table-search__clear"
          aria-label="清空表格搜索关键词"
          @click="clearTableSearch"
        >
          <X :size="14" aria-hidden="true" />
        </button>
      </div>
      <span v-if="isFiltering" class="data-table-search__count" role="status">
        匹配 {{ filteredRows.length }} / 共 {{ rows.length }} 条
      </span>
    </div>

    <div
      ref="scrollContainerRef"
      class="data-table-scroll"
      tabindex="0"
      role="region"
      aria-label="数据表格"
      @scroll.passive="handleScroll"
    >
      <table
        aria-label="查询结果"
        :class="{ 'is-fixed': fixedLayout, 'is-locked': isColumnWidthLocked }"
        :style="tableStyle"
      >
        <colgroup>
          <col v-if="showRowNumbers" style="width: 64px" />
          <col v-for="column in columns" :key="column.key" :style="getColumnStyle(column)" />
        </colgroup>
        <thead>
          <tr ref="headerRowRef">
            <th v-if="showRowNumbers" class="row-number" scope="col">序号</th>
            <th v-if="columns.length === 0" scope="col" aria-label="数据"></th>
            <th v-for="column in columns" :key="column.key" scope="col">{{ column.label }}</th>
          </tr>
        </thead>
        <tbody v-if="!error && !(loading && rows.length === 0) && filteredRows.length > 0">
          <tr v-if="visibleRange.topHeight > 0" class="virtual-spacer" aria-hidden="true">
            <td :colspan="columnCount" :style="{ height: visibleRange.topHeight + 'px' }"></td>
          </tr>
          <tr v-for="item in visibleRows" :key="item.index">
            <td v-if="showRowNumbers" class="row-number">{{ item.index + 1 }}</td>
            <td v-for="column in columns" :key="column.key" class="data-cell">
              <slot :name="'cell-' + column.key" :row="item.row" :value="item.row[column.key]">
                {{ formatValue(item.row[column.key]) }}
              </slot>
            </td>
          </tr>
          <tr v-if="visibleRange.bottomHeight > 0" class="virtual-spacer" aria-hidden="true">
            <td :colspan="columnCount" :style="{ height: visibleRange.bottomHeight + 'px' }"></td>
          </tr>
          <tr v-if="loadingMore" class="loading-more-row">
            <td :colspan="columnCount" class="loading-more-cell">
              <div class="loading-more-indicator" role="status" aria-live="polite">
                <LoaderCircle class="loading-spinner" :size="16" aria-hidden="true" />
                <span>{{ loadingMoreText }}</span>
              </div>
            </td>
          </tr>
        </tbody>
      </table>

      <!-- 加载中 / 错误 / 空状态固定在滚动容器可视区居中，避免宽表横向偏移。 -->
      <div
        v-if="error || (loading && rows.length === 0) || filteredRows.length === 0"
        class="table-state-panel"
      >
        <p v-if="error" class="query-error" role="alert">{{ error }}</p>
        <div
          v-else-if="loading && rows.length === 0"
          class="loading-indicator"
          role="status"
          aria-live="polite"
        >
          <LoaderCircle class="loading-spinner" :size="24" aria-hidden="true" />
          <span>正在加载数据…</span>
        </div>
        <p v-else role="status">{{ statusText }}</p>
      </div>
    </div>

    <div
      v-if="loading && rows.length > 0"
      class="data-table-overlay"
      role="status"
      aria-live="polite"
    >
      <div class="loading-pill">
        <LoaderCircle class="loading-spinner" :size="18" aria-hidden="true" />
        <span>正在加载…</span>
      </div>
    </div>
  </div>
</template>

<style scoped>
.data-table-shell {
  position: relative;
  display: flex;
  flex: none;
  flex-direction: column;
  min-height: 0;
  overflow: hidden;
  contain: layout style;
  background: var(--overview-panel, var(--surface));
  border: 1px solid var(--overview-border, var(--border));
  border-radius: var(--radius-lg, 16px);
  box-shadow: var(--shadow-card);
}

.data-table-toolbar {
  display: flex;
  flex: none;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 10px 16px;
  background: var(--overview-surface, #f8fafc);
  border-bottom: 1px solid var(--overview-border, var(--border));
}

.data-table-search {
  display: flex;
  align-items: center;
  gap: 8px;
  width: min(320px, 100%);
  height: 34px;
  padding: 0 10px;
  color: var(--overview-muted, #64748b);
  background: var(--overview-panel, #ffffff);
  border: 1px solid var(--overview-border-strong, rgba(15, 23, 42, 0.14));
  border-radius: 10px;
  transition: border-color 0.15s ease, box-shadow 0.15s ease;
}

.data-table-search:focus-within {
  border-color: var(--overview-accent, #fb7299);
  box-shadow: 0 0 0 3px var(--overview-accent-soft, rgba(251, 114, 153, 0.14));
}

.data-table-search input {
  flex: 1 1 auto;
  min-width: 0;
  height: 100%;
  padding: 0;
  color: var(--overview-text, #0f172a);
  font-size: 13px;
  background: transparent;
  border: 0;
  outline: none;
}

.data-table-search input::placeholder {
  color: var(--overview-faint, #94a3b8);
}

.data-table-search__clear {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  padding: 0;
  color: var(--overview-muted, #64748b);
  background: transparent;
  border: 0;
  border-radius: 6px;
  cursor: pointer;
}

.data-table-search__clear:hover {
  color: var(--overview-text, #0f172a);
  background: var(--overview-surface-hover, #f1f5fb);
}

.data-table-search__count {
  color: var(--overview-muted, #64748b);
  font-size: 12px;
  font-weight: 500;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.data-table-progress {
  position: absolute;
  top: 0;
  right: 0;
  left: 0;
  z-index: 6;
  height: 3px;
  overflow: hidden;
  background: var(--overview-accent-soft, #fff1f5);
}

.data-table-progress::after {
  position: absolute;
  top: 0;
  bottom: 0;
  left: -35%;
  width: 35%;
  background: var(--accent-gradient, linear-gradient(90deg, #fb7299, #00aeec));
  border-radius: 999px;
  content: '';
  animation: table-progress-slide 1.15s ease-in-out infinite;
}

.data-table-shell.is-loading .data-table-scroll tbody {
  opacity: 0.55;
  transition: opacity 0.16s ease;
}

.data-table-overlay {
  position: absolute;
  inset: 0;
  z-index: 6;
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgba(255, 255, 255, 0.55);
  backdrop-filter: blur(1.5px);
  pointer-events: none;
}

.loading-indicator,
.loading-pill {
  display: inline-flex;
  align-items: center;
  gap: 10px;
  color: var(--overview-accent-strong, #e14d79);
  font-size: 14px;
  font-weight: 600;
}

.loading-pill {
  padding: 10px 18px;
  background: var(--overview-panel, #ffffff);
  border: 1px solid var(--overview-accent-border, #fecdd9);
  border-radius: 999px;
  box-shadow: 0 8px 24px rgba(15, 23, 42, 0.1);
}

.loading-spinner {
  flex: none;
  animation: table-spin 0.85s linear infinite;
}

@keyframes table-spin {
  from {
    transform: rotate(0deg);
  }
  to {
    transform: rotate(360deg);
  }
}

@keyframes table-progress-slide {
  0% {
    left: -35%;
  }
  100% {
    left: 100%;
  }
}

.data-table-scroll {
  flex: 1;
  min-width: 0;
  min-height: 0;
  max-height: max(360px, calc(100vh - 250px));
  overflow: auto;
  scrollbar-width: thin;
  scrollbar-color: rgba(15, 23, 42, 0.16) transparent;
}

table {
  width: 100%;
  min-width: max-content;
  border-spacing: 0;
  border-collapse: separate;
  font-size: 13px;
}

table.is-fixed {
  min-width: 0;
  table-layout: fixed;
}

table.is-locked {
  min-width: 100%;
  table-layout: fixed;
}

.is-fixed .data-cell {
  min-width: 0;
  max-width: none;
}

th {
  position: sticky;
  top: 0;
  z-index: 2;
  min-width: 130px;
  padding: 13px 16px;
  color: var(--overview-muted, var(--text-muted));
  text-align: left;
  white-space: nowrap;
  background: #f8fafd;
  border-bottom: 1px solid var(--overview-border, var(--border));
  font-size: 12px;
  font-weight: 700;
  letter-spacing: 0.02em;
}

td {
  padding: 13px 16px;
  color: var(--text);
  border-bottom: 1px solid rgba(15, 23, 42, 0.05);
  transition: background-color 0.14s ease;
}

tbody tr:last-child td {
  border-bottom: 0;
}

tbody tr:hover td:not(.empty-state):not(.loading-more-cell) {
  background: #fff8fb;
}

th.row-number,
td.row-number {
  position: sticky;
  left: 0;
  min-width: 64px;
  width: 64px;
  text-align: right;
  font-variant-numeric: tabular-nums;
  box-shadow: inset -1px 0 0 rgba(15, 23, 42, 0.05);
}

th.row-number {
  z-index: 3;
}

td.row-number {
  color: var(--overview-faint, var(--text-faint));
  font-weight: 500;
  background: var(--overview-panel, var(--surface));
}

tbody tr:hover td.row-number {
  color: var(--accent-strong);
  background: #fff8fb;
}

.table-state-panel {
  position: sticky;
  left: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  min-height: 200px;
  padding: 24px 16px;
  color: var(--overview-faint, var(--text-faint));
  text-align: center;
}

.table-state-panel p {
  margin: 0;
  font-size: 13px;
}

.data-cell {
  min-width: 130px;
  max-width: 560px;
  overflow-wrap: anywhere;
  white-space: pre-wrap;
  vertical-align: top;
  font-variant-numeric: tabular-nums;
}

.virtual-spacer td {
  padding: 0;
  border: 0;
  pointer-events: none;
}

.loading-more-cell {
  padding: 14px 16px;
  text-align: center;
  background: var(--overview-surface, #f8fafd);
}

.loading-more-indicator {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  color: var(--overview-accent-strong, #e14d79);
  font-size: 13px;
  font-weight: 500;
}

.query-error {
  display: inline-block;
  padding: 8px 14px;
  color: var(--danger, #dc2626);
  background: var(--danger-soft, #fef2f2);
  border: 1px solid var(--danger-border, #fecaca);
  border-radius: 10px;
}

@media (max-width: 760px) {
  .data-table-toolbar {
    padding: 10px 12px;
  }

  .data-table-search {
    width: 100%;
  }

  .data-table-scroll {
    max-height: max(300px, calc(100vh - 280px));
    max-height: max(300px, calc(100dvh - 280px));
  }

  th,
  td {
    padding: 10px 12px;
  }

  th {
    min-width: 100px;
  }

  th.row-number,
  td.row-number {
    min-width: 48px;
    width: 48px;
    padding: 10px 8px;
  }

  .data-cell {
    min-width: 100px;
    max-width: 280px;
  }
}

@media (max-width: 480px) {
  th,
  td {
    padding: 9px 10px;
    font-size: 12px;
  }

  .data-cell {
    max-width: 220px;
  }
}
</style>
