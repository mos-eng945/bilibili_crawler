<script setup>
import { onActivated, onBeforeUnmount, onDeactivated, onMounted, ref } from 'vue'
import { storeToRefs } from 'pinia'
import { clearTasks, getTasks, retryTask } from '@/api'
import { useAuthStore } from '@/stores'
import BvidLink from '@/components/BvidLink.vue'

const authStore = useAuthStore()
const { token } = storeToRefs(authStore)

const items = ref([])
const total = ref(0)
const loading = ref(false)
const clearing = ref(false)
const retryingTaskId = ref(null)
const error = ref('')
const notice = ref('')
const statusFilter = ref('')
const limitOption = ref(50)

let activeController = null
let pollTimer = null
let isPanelActive = false
let skipNextActivated = false

const RUNNING_POLL_INTERVAL_MS = 2000
const IDLE_POLL_INTERVAL_MS = 5000

function getTaskTypeLabel(taskType) {
  if (taskType === 'crawl_all') {
    return '全部采集'
  }
  if (taskType === 'crawl_content') {
    return '后台采集内容'
  }
  if (taskType === 'crawl_info') {
    return '采集信息'
  }
  if (taskType === 'crawl_comments') {
    return '采集评论'
  }
  if (taskType === 'crawl_danmaku') {
    return '采集弹幕'
  }
  if (taskType === 'crawl_subtitles') {
    return '采集字幕'
  }
  if (taskType === 'crawl_recommend') {
    return '推荐采集'
  }
  if (taskType === 'crawl_up') {
    return 'UP 主采集'
  }
  if (taskType === 'analysis') {
    return '数据分析'
  }
  return taskType || '未知'
}

function isVideoBvid(value) {
  return typeof value === 'string' && /^BV[0-9A-Za-z]{10}$/.test(value.trim())
}

function extractUpMid(value) {
  if (typeof value === 'string' && value.startsWith('UP:')) {
    return value.slice(3).trim()
  }
  return ''
}

function getStatusLabel(status) {
  if (status === 'running') {
    return '运行中'
  }
  if (status === 'succeeded') {
    return '已完成'
  }
  if (status === 'failed') {
    return '失败'
  }
  if (status === 'cancelled') {
    return '已停止'
  }
  return status || '—'
}

function getStatusClass(status) {
  if (status === 'succeeded') {
    return 'is-succeeded'
  }
  if (status === 'failed') {
    return 'is-failed'
  }
  if (status === 'running') {
    return 'is-running'
  }
  return 'is-cancelled'
}

function cancelRequest() {
  if (activeController) {
    activeController.abort()
    activeController = null
  }
}

function stopPolling() {
  if (pollTimer !== null) {
    clearTimeout(pollTimer)
    pollTimer = null
  }
}

function hasRunningTask() {
  for (const item of items.value) {
    if (item && item.status === 'running') {
      return true
    }
  }
  return false
}

function scheduleNextPoll() {
  stopPolling()
  if (!isPanelActive) {
    return
  }
  if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
    return
  }

  let delayMs = IDLE_POLL_INTERVAL_MS
  if (hasRunningTask()) {
    delayMs = RUNNING_POLL_INTERVAL_MS
  }

  pollTimer = setTimeout(() => {
    pollTimer = null
    if (!isPanelActive || loading.value || clearing.value) {
      scheduleNextPoll()
      return
    }
    loadTasks({ silent: true })
  }, delayMs)
}

async function loadTasks(options = {}) {
  const silent = Boolean(options && options.silent)
  cancelRequest()
  stopPolling()
  const controller = new AbortController()
  activeController = controller
  if (!silent) {
    loading.value = true
  }
  error.value = ''

  try {
    const result = await getTasks(token.value, {
      status: statusFilter.value,
      limit: Number(limitOption.value),
      signal: controller.signal,
    })
    if (activeController !== controller) {
      return
    }
    if (Array.isArray(result.items)) {
      items.value = result.items
      total.value = Number(result.total || result.items.length)
    } else {
      items.value = []
      total.value = 0
    }
  } catch (err) {
    if (activeController === controller && !controller.signal.aborted) {
      error.value = err.message || '加载任务记录失败'
    }
  } finally {
    if (activeController === controller) {
      activeController = null
      if (!silent) {
        loading.value = false
      }
      scheduleNextPoll()
    }
  }
}

function handleVisibilityChange() {
  if (!isPanelActive) {
    return
  }
  if (document.visibilityState === 'visible') {
    loadTasks({ silent: true })
  } else {
    stopPolling()
  }
}

function getRetryButtonLabel(item) {
  if (retryingTaskId.value === item.id) {
    return '提交中…'
  }
  if (item.task_type === 'analysis') {
    return '重新分析'
  }
  return '重新采集'
}

async function handleRetryTask(item) {
  if (!item || retryingTaskId.value !== null || clearing.value || item.status === 'running') {
    return
  }

  retryingTaskId.value = item.id
  error.value = ''
  notice.value = ''

  try {
    const result = await retryTask(item.id, token.value)
    if (result && result.message) {
      notice.value = result.message
    } else {
      notice.value = '已重新发起任务，正在后台执行'
    }
    // 后台异步任务刚入队，稍作延迟后静默刷新即可看到新的运行中记录。
    setTimeout(() => {
      if (isPanelActive) {
        loadTasks({ silent: true })
      }
    }, 350)
  } catch (err) {
    error.value = err.message || '重新发起任务失败'
  } finally {
    retryingTaskId.value = null
  }
}

async function handleClearTasks() {
  if (clearing.value || loading.value) {
    return
  }

  clearing.value = true
  error.value = ''
  notice.value = ''

  try {
    const result = await clearTasks(token.value)
    const deletedCount = Number((result && result.deleted) || 0)
    notice.value = `已清空 ${deletedCount} 条已结束任务记录`
    await loadTasks()
  } catch (err) {
    error.value = err.message || '清空任务记录失败'
  } finally {
    clearing.value = false
  }
}

onMounted(() => {
  isPanelActive = true
  skipNextActivated = true
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', handleVisibilityChange)
  }
  loadTasks()
})

onActivated(() => {
  isPanelActive = true
  if (skipNextActivated) {
    skipNextActivated = false
    return
  }
  // KeepAlive 切回任务列表时静默拉取最新记录，避免保留旧列表。
  loadTasks({ silent: items.value.length > 0 })
})

onDeactivated(() => {
  isPanelActive = false
  stopPolling()
  cancelRequest()
})

onBeforeUnmount(() => {
  isPanelActive = false
  stopPolling()
  if (typeof document !== 'undefined') {
    document.removeEventListener('visibilitychange', handleVisibilityChange)
  }
  cancelRequest()
})
</script>

<template>
  <section class="query-panel task-panel" aria-labelledby="task-panel-title">
    <header class="task-panel-header">
      <div>
        <h2 id="task-panel-title">我的任务记录</h2>
        <p class="task-panel-desc">
          仅展示当前登录账号发起的采集与分析任务状态及错误信息（当前返回 {{ total }} 条）。
        </p>
      </div>
      <div class="task-panel-controls">
        <label class="sr-only" for="task-status-filter">按状态筛选</label>
        <select
          id="task-status-filter"
          v-model="statusFilter"
          class="task-select"
          :disabled="loading || clearing"
          @change="loadTasks"
        >
          <option value="">全部状态</option>
          <option value="running">运行中</option>
          <option value="succeeded">已完成</option>
          <option value="failed">失败</option>
          <option value="cancelled">已停止</option>
        </select>

        <label class="sr-only" for="task-limit-select">返回条数</label>
        <select
          id="task-limit-select"
          v-model.number="limitOption"
          class="task-select"
          :disabled="loading || clearing"
          @change="loadTasks"
        >
          <option :value="20">最近 20 条</option>
          <option :value="50">最近 50 条</option>
          <option :value="100">最近 100 条</option>
          <option :value="200">最近 200 条</option>
        </select>

        <button
          class="task-clear-btn"
          type="button"
          :disabled="loading || clearing || items.length === 0"
          @click="handleClearTasks"
        >
          清空记录
        </button>
      </div>
    </header>

    <p v-if="notice" class="query-note" role="status">{{ notice }}</p>
    <p v-if="loading" role="status">正在加载任务记录…</p>
    <p v-else-if="error" class="query-error" role="alert">{{ error }}</p>
    <p v-else-if="items.length === 0" class="task-empty">暂无任务记录。</p>

    <div v-else class="task-table-wrap">
      <table class="task-table">
        <thead>
          <tr>
            <th scope="col">目标 / BV 号</th>
            <th scope="col">任务类型</th>
            <th scope="col">状态</th>
            <th scope="col">开始时间</th>
            <th scope="col">结束时间</th>
            <th scope="col">说明 / 错误</th>
            <th scope="col">操作</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="item in items" :key="item.id" class="task-row">
            <td>
              <BvidLink v-if="isVideoBvid(item.bvid)" :bvid="item.bvid" />
              <span v-else>{{ item.bvid || '—' }}</span>
            </td>
            <td>{{ getTaskTypeLabel(item.task_type) }}</td>
            <td>
              <span class="task-status" :class="getStatusClass(item.status)">
                {{ getStatusLabel(item.status) }}
              </span>
            </td>
            <td>{{ item.started_at }}</td>
            <td>{{ item.finished_at || '—' }}</td>
            <td class="task-msg-cell" :title="item.error_message || item.message || ''">
              <span v-if="item.error_message" class="task-error-text">{{ item.error_message }}</span>
              <span v-else>{{ item.message || '—' }}</span>
            </td>
            <td>
              <div class="task-row-links">
                <button
                  class="task-inline-btn is-retry"
                  type="button"
                  :disabled="item.status === 'running' || retryingTaskId !== null || clearing"
                  @click="handleRetryTask(item)"
                >
                  {{ getRetryButtonLabel(item) }}
                </button>
                <RouterLink
                  v-if="item.task_type === 'crawl_recommend'"
                  class="task-inline-link"
                  :to="{ path: '/overview', query: { type: 'search' } }"
                >
                  查看推荐
                </RouterLink>
                <RouterLink
                  v-else-if="item.task_type === 'crawl_up'"
                  class="task-inline-link"
                  :to="{ path: '/overview', query: { type: 'up', mid: extractUpMid(item.bvid) } }"
                >
                  查看 UP 主
                </RouterLink>
                <template v-else-if="isVideoBvid(item.bvid)">
                  <RouterLink
                    class="task-inline-link"
                    :to="{ path: '/video', query: { bvid: item.bvid } }"
                  >
                    视频数据
                  </RouterLink>
                  <RouterLink
                    class="task-inline-link is-cyan"
                    :to="{ path: '/analysis', query: { bvid: item.bvid } }"
                  >
                    分析结果
                  </RouterLink>
                </template>
              </div>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  </section>
</template>

<style scoped>
.task-panel {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.task-panel-header {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
}

.task-panel-header h2 {
  margin: 0;
}

.task-panel-desc {
  margin: 4px 0 0;
  color: var(--overview-muted, #64748b);
  font-size: 13px;
}

.task-panel-controls {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}

.task-select,
.task-clear-btn,
.task-inline-btn {
  height: 32px;
  padding: 0 12px;
  color: var(--overview-text, #0f172a);
  font: inherit;
  font-size: 13px;
  background: #ffffff;
  border: 1px solid var(--overview-border-strong, rgba(15, 23, 42, 0.14));
  border-radius: 8px;
}

.task-clear-btn,
.task-inline-btn {
  font-weight: 500;
  cursor: pointer;
}

.task-inline-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  box-sizing: border-box;
  height: 28px;
  min-width: 48px;
  padding: 0 10px;
  font-size: 12px;
  line-height: 1;
  border-radius: 6px;
}

.task-clear-btn {
  color: #be123c;
  background: #fff1f2;
  border-color: #fecdd3;
}

.task-clear-btn:disabled,
.task-inline-btn:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}

.task-empty {
  margin: 0;
  color: var(--overview-muted, #64748b);
  font-size: 13px;
}

.task-table-wrap {
  overflow-x: auto;
}

.task-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 13px;
}

.task-table th,
.task-table td {
  padding: 10px 12px;
  text-align: left;
  border-bottom: 1px solid var(--overview-border, rgba(15, 23, 42, 0.08));
  white-space: nowrap;
}

.task-table th {
  color: var(--overview-muted, #64748b);
  font-weight: 600;
}

.task-row:hover {
  background: var(--overview-surface, #f8fafd);
}

.task-msg-cell {
  max-width: 240px;
  overflow: hidden;
  text-overflow: ellipsis;
}

.task-row-links {
  display: flex;
  align-items: center;
  gap: 6px;
}

.task-inline-link {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  box-sizing: border-box;
  height: 28px;
  min-width: 78px;
  padding: 0 10px;
  color: var(--accent-strong, #e14d79);
  font-size: 12px;
  font-weight: 600;
  line-height: 1;
  text-decoration: none;
  background: var(--accent-soft, #fff1f5);
  border: 1px solid transparent;
  border-radius: 6px;
}

.task-inline-link.is-cyan {
  min-width: 72px;
  color: var(--cyan-strong, #0284c7);
  background: var(--cyan-soft, #eef9ff);
}

.task-inline-btn.is-retry {
  min-width: 72px;
  color: #0f766e;
  background: #f0fdfa;
  border-color: rgba(15, 118, 110, 0.25);
}

.task-inline-btn.is-retry:hover:not(:disabled) {
  background: #ccfbf1;
}

.task-error-text {
  color: #be123c;
}

.task-status {
  display: inline-block;
  padding: 2px 8px;
  font-size: 12px;
  font-weight: 600;
  border-radius: 999px;
}

.task-status.is-succeeded {
  color: #047857;
  background: #ecfdf5;
}

.task-status.is-running {
  color: #0369a1;
  background: #e0f2fe;
}

.task-status.is-failed {
  color: #be123c;
  background: #fff1f2;
}

.task-status.is-cancelled {
  color: var(--overview-muted, #64748b);
  background: #f1f5f9;
}
</style>
