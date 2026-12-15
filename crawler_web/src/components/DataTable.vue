<script setup>
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'

// 表格只负责展示列、记录和状态，数据请求由页面管理。
const props = defineProps({
  columns: { type: Array, default: () => [] },
  rows: { type: Array, default: () => [] },
  loading: { type: Boolean, default: false },
  error: { type: String, default: '' },
  emptyText: { type: String, default: '暂无数据' },
  showRowNumbers: { type: Boolean, default: true },
  fixedLayout: { type: Boolean, default: false },
  virtualThreshold: { type: Number, default: 60 },
  estimatedRowHeight: { type: Number, default: 46 },
  overscan: { type: Number, default: 8 },
})

const scrollContainerRef = ref(null)
const scrollTop = ref(0)
const viewportHeight = ref(600)

let scrollFrameId = null
let resizeObserver = null

const columnCount = computed(() => {
  const count = Math.max(props.columns.length, 1)
  if (props.showRowNumbers) {
    return count + 1
  }
  return count
})

const statusText = computed(() => {
  if (props.loading) {
    return '加载中…'
  }
  return props.emptyText
})

// 数据量超过阈值时自动启用虚拟滚动，仅渲染可视区域附近的行以降低 DOM 数量。
const isVirtual = computed(() => {
  return props.rows.length > props.virtualThreshold
})

const visibleRange = computed(() => {
  const total = props.rows.length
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
      row: props.rows[index],
      index,
    })
  }
  return slice
})

function updateViewportHeight() {
  const container = scrollContainerRef.value
  if (container && container.clientHeight > 0) {
    viewportHeight.value = container.clientHeight
  }
}

function handleScroll() {
  if (!isVirtual.value) {
    return
  }
  if (scrollFrameId !== null) {
    return
  }

  // 按刷新帧合并滚动事件，避免高频触发重复计算。
  scrollFrameId = window.requestAnimationFrame(() => {
    scrollFrameId = null
    if (scrollContainerRef.value) {
      scrollTop.value = scrollContainerRef.value.scrollTop
    }
  })
}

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
  },
)

onMounted(() => {
  updateViewportHeight()
  if (typeof ResizeObserver !== 'undefined' && scrollContainerRef.value) {
    resizeObserver = new ResizeObserver(() => {
      updateViewportHeight()
    })
    resizeObserver.observe(scrollContainerRef.value)
  }
})

onBeforeUnmount(() => {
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
  <div class="data-table-shell" :aria-busy="loading">
    <div
      ref="scrollContainerRef"
      class="data-table-scroll"
      tabindex="0"
      role="region"
      aria-label="数据表格"
      @scroll.passive="handleScroll"
    >
      <table aria-label="查询结果" :class="{ 'is-fixed': fixedLayout }">
        <colgroup>
          <col v-if="showRowNumbers" style="width: 64px" />
          <col v-for="column in columns" :key="column.key" :style="{ width: column.width }" />
        </colgroup>
        <thead>
          <tr>
            <th v-if="showRowNumbers" class="row-number" scope="col">序号</th>
            <th v-if="columns.length === 0" scope="col" aria-label="数据"></th>
            <th v-for="column in columns" :key="column.key" scope="col">{{ column.label }}</th>
          </tr>
        </thead>
        <tbody>
          <tr v-if="loading || error || rows.length === 0">
            <td class="empty-state" :colspan="columnCount">
              <p v-if="error" class="query-error" role="alert">{{ error }}</p>
              <p v-else role="status">{{ statusText }}</p>
            </td>
          </tr>
          <template v-else>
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
          </template>
        </tbody>
      </table>
    </div>
  </div>
</template>

<style scoped>
.data-table-shell {
  display: flex;
  flex: none;
  min-height: 0;
  overflow: hidden;
  contain: layout style;
  background: var(--overview-panel, var(--surface));
  border: 1px solid var(--overview-border, var(--border));
  border-radius: var(--radius-lg, 16px);
  box-shadow: var(--shadow-card);
}

.data-table-scroll {
  flex: 1;
  min-width: 0;
  min-height: 0;
  max-height: min(64vh, 600px);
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

tbody tr:hover td:not(.empty-state) {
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

.empty-state {
  height: 200px;
  color: var(--overview-faint, var(--text-faint));
  text-align: center;
  vertical-align: middle;
}

.data-cell {
  min-width: 130px;
  max-width: 420px;
  overflow-wrap: anywhere;
  white-space: pre-wrap;
  vertical-align: top;
  font-variant-numeric: tabular-nums;
}

.empty-state p {
  margin: 0;
  font-size: 13px;
}

.virtual-spacer td {
  padding: 0;
  border: 0;
  pointer-events: none;
}

.query-error {
  display: inline-block;
  padding: 8px 14px;
  color: var(--danger, #dc2626);
  background: var(--danger-soft, #fef2f2);
  border: 1px solid var(--danger-border, #fecaca);
  border-radius: 10px;
}
</style>
