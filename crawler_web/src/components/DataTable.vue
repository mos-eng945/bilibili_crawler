<script setup>
import { computed } from 'vue'

// 表格只负责展示列、记录和状态，数据请求由页面管理。
const props = defineProps({
  columns: { type: Array, default: () => [] },
  rows: { type: Array, default: () => [] },
  loading: { type: Boolean, default: false },
  error: { type: String, default: '' },
  emptyText: { type: String, default: '暂无数据' },
  showRowNumbers: { type: Boolean, default: true },
  fixedLayout: { type: Boolean, default: false },
})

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
    <div class="data-table-scroll" tabindex="0" role="region" aria-label="数据表格">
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
          <tr v-for="(row, index) in rows" v-else :key="index">
            <td v-if="showRowNumbers" class="row-number">{{ index + 1 }}</td>
            <td v-for="column in columns" :key="column.key" class="data-cell">
              <slot :name="'cell-' + column.key" :row="row" :value="row[column.key]">
                {{ formatValue(row[column.key]) }}
              </slot>
            </td>
          </tr>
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
  background: var(--overview-panel);
  border: 1px solid var(--overview-border);
  border-radius: 8px;
}

.data-table-scroll {
  flex: 1;
  min-width: 0;
  min-height: 0;
  max-height: min(60vh, 560px);
  overflow: auto;
}

table {
  width: 100%;
  min-width: max-content;
  border-spacing: 0;
  border-collapse: separate;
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
  min-width: 140px;
  padding: 10px 14px;
  color: var(--overview-muted);
  text-align: left;
  white-space: nowrap;
  background: #f1f3f5;
  border-bottom: 1px solid var(--overview-border-strong);
  font-size: 11px;
  font-weight: 650;
}

td {
  padding: 11px 14px;
  border-bottom: 1px solid #eef0f2;
}

th.row-number,
td.row-number {
  position: sticky;
  left: 0;
  min-width: 64px;
  width: 64px;
  text-align: right;
}

th.row-number {
  z-index: 3;
}

.empty-state {
  height: 160px;
  color: var(--overview-faint);
  text-align: center;
  vertical-align: middle;
}

td.row-number {
  background: var(--overview-panel);
}

.data-cell {
  min-width: 140px;
  max-width: 420px;
  overflow-wrap: anywhere;
  white-space: pre-wrap;
  vertical-align: top;
}

.empty-state p {
  margin: 0;
}

.query-error {
  color: var(--danger, #b42318);
}

</style>
