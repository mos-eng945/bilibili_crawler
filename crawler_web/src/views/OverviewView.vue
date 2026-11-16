<script setup>
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { Search } from '@lucide/vue'
import { getVideo } from '@/api'
import DataTable from '@/components/DataTable.vue'
import { VIDEO_FIELD_LABELS } from '@/config/videoFields'

const categories = [
  { id: 'all', label: '全部' },
  { id: 'hot', label: '热搜' },
  { id: 'search', label: '搜索' },
  { id: 'up', label: 'UP 主' },
  { id: 'video', label: '视频' },
]

const selectedCategory = ref('all')
const searchQuery = ref('')
const video = ref(null)
const loading = ref(false)
const error = ref('')
let activeRequest = null

const searchPlaceholder = computed(() => {
  if (selectedCategory.value === 'video') return '输入 BV 号查询视频'
  return '搜索数据'
})

const emptyText = computed(() => {
  if (selectedCategory.value === 'video') return '输入 BV 号后查询视频信息'
  return '暂无数据'
})

const columns = computed(() => {
  if (selectedCategory.value !== 'video') return []
  return [
    { key: 'field', label: '字段', width: '120px' },
    { key: 'value', label: '内容' },
  ]
})

const rows = computed(() => {
  if (!video.value) return []
  // 单视频按字段逐行展示，避免全部字段横向铺开。
  return Object.entries(video.value).map(([key, value]) => ({
    field: VIDEO_FIELD_LABELS[key] || key,
    value,
  }))
})

function cancelVideoRequest() {
  if (activeRequest) {
    activeRequest.abort()
    activeRequest = null
  }
  loading.value = false
}

// 切换类型时清空单视频查询结果，并取消旧请求，避免结果出现在其他类型下。
watch(selectedCategory, () => {
  cancelVideoRequest()
  video.value = null
  error.value = ''
  searchQuery.value = ''
})
onBeforeUnmount(cancelVideoRequest)

async function searchVideo() {
  if (selectedCategory.value !== 'video' || loading.value) return

  video.value = null
  error.value = ''
  if (!searchQuery.value.trim()) {
    error.value = '请输入视频 BV 号'
    return
  }

  const request = new AbortController()
  activeRequest = request
  loading.value = true
  try {
    const data = await getVideo(searchQuery.value, { signal: request.signal })
    if (activeRequest !== request) return
    video.value = data
  } catch (err) {
    if (request.signal.aborted) return
    error.value = err.message || '查询视频失败'
  } finally {
    if (activeRequest === request) {
      activeRequest = null
      loading.value = false
    }
  }
}
</script>

<template>
  <section class="overview" aria-labelledby="overview-title">
    <header class="overview-header">
      <h1 id="overview-title">数据概览</h1>
    </header>

    <div class="overview-toolbar">
      <nav class="category-tabs" aria-label="数据类型">
        <button
          v-for="category in categories"
          :key="category.id"
          type="button"
          :class="{ 'is-active': selectedCategory === category.id }"
          :aria-pressed="selectedCategory === category.id"
          @click="selectedCategory = category.id"
        >
          {{ category.label }}
        </button>
      </nav>

      <form class="data-search" role="search" @submit.prevent="searchVideo">
        <Search :size="16" aria-hidden="true" />
        <label class="sr-only" for="overview-search">{{ searchPlaceholder }}</label>
        <input
          id="overview-search"
          v-model="searchQuery"
          type="search"
          :placeholder="searchPlaceholder"
          :disabled="loading"
        />
        <button v-if="selectedCategory === 'video'" type="submit" :disabled="loading">
          查询
        </button>
      </form>
    </div>

    <DataTable
      :columns="columns"
      :rows="rows"
      :loading="loading"
      :error="error"
      :empty-text="emptyText"
      :show-row-numbers="selectedCategory !== 'video'"
      :fixed-layout="selectedCategory === 'video'"
    />
  </section>
</template>

<style scoped>
.overview {
  --overview-border: #e3e5e9;
  --overview-border-strong: #d0d5dc;
  --overview-panel: #ffffff;
  --overview-surface: #f8f9fa;
  --overview-text: #1b1d22;
  --overview-muted: #626771;
  --overview-faint: #949aa3;
  --overview-accent: #fb7299;
  --overview-accent-soft: #fdeef4;

  display: flex;
  flex-direction: column;
  gap: 18px;
  min-height: 0;
  color: var(--overview-text);
}

.overview-header h1 {
  margin: 0;
  font-size: 28px;
  line-height: 1.2;
}

.overview-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 18px;
  min-height: 48px;
  padding: 8px;
  background: var(--overview-panel);
  border: 1px solid var(--overview-border);
  border-radius: 8px;
}

.category-tabs {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}

.category-tabs button {
  height: 32px;
  padding: 0 12px;
  color: var(--overview-muted);
  background: transparent;
  border: 0;
  border-radius: 5px;
  cursor: pointer;
}

.category-tabs button:hover {
  color: var(--overview-text);
  background: var(--overview-surface);
}

.category-tabs button.is-active {
  color: #a7395d;
  background: var(--overview-accent-soft);
}

.data-search {
  display: flex;
  flex: 0 1 300px;
  align-items: center;
  gap: 8px;
  height: 36px;
  min-width: 180px;
  padding: 0 11px;
  color: var(--overview-faint);
  background: var(--overview-surface);
  border: 1px solid var(--overview-border);
  border-radius: 6px;
}

.data-search:focus-within {
  border-color: var(--overview-accent);
  box-shadow: 0 0 0 2px rgba(251, 114, 153, 0.12);
}

.data-search input {
  flex: 1;
  width: 100%;
  min-width: 0;
  padding: 0;
  background: transparent;
  border: 0;
  outline: 0;
}

.data-search button {
  flex: none;
  padding: 3px 8px;
  color: #a7395d;
  background: var(--overview-accent-soft);
  border: 0;
  border-radius: 4px;
  cursor: pointer;
}

.data-search button:disabled {
  cursor: wait;
  opacity: 0.6;
}

.sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  margin: -1px;
  overflow: hidden;
  clip: rect(0, 0, 0, 0);
  white-space: nowrap;
  border: 0;
}

@media (max-width: 760px) {
  .overview-toolbar {
    align-items: stretch;
    flex-direction: column;
  }

  .data-search {
    flex-basis: 36px;
    width: 100%;
  }
}
</style>
