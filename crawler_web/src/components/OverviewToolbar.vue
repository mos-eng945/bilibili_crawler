<script setup>
import { computed } from 'vue'
import { LoaderCircle, Search } from '@lucide/vue'
import { DURATION_OPTIONS } from '@/config/recommendOptions'

// 筛选条件由父页面双向绑定，本组件只负责展示工具栏控件和触发查询。
const categoryId = defineModel('categoryId', { type: String, default: '' })
const sortBy = defineModel('sortBy', { type: String, default: 'score' })
const durationPreset = defineModel('durationPreset', { type: String, default: 'all' })
const searchQuery = defineModel('searchQuery', { type: String, default: '' })

const props = defineProps({
  selectedCategory: { type: String, required: true },
  learningCategories: { type: Array, default: () => [] },
  searchPlaceholder: { type: String, default: '' },
  loading: { type: Boolean, default: false },
  categoriesLoading: { type: Boolean, default: false },
})

const emit = defineEmits(['submit', 'filter-change'])

const scoreSortLabel = computed(() => {
  if (props.selectedCategory === 'search') {
    return '综合评分'
  }
  return '评分'
})

const submitButtonText = computed(() => {
  if (props.loading) {
    return '查询中…'
  }
  return '查询'
})

function handleFilterChange() {
  emit('filter-change')
}
</script>

<template>
  <form class="overview-toolbar query-controls" role="search" @submit.prevent="$emit('submit')">
    <template v-if="selectedCategory !== 'up'">
      <label for="learning-category">学习方向</label>
      <select
        id="learning-category"
        v-model="categoryId"
        :disabled="loading || categoriesLoading"
        @change="handleFilterChange"
      >
        <option value="">自动 / 全部方向</option>
        <option v-for="category in learningCategories" :key="category.id" :value="category.id">
          {{ category.name }}
        </option>
      </select>

      <label for="video-sort">排序</label>
      <select
        id="video-sort"
        v-model="sortBy"
        :disabled="loading"
        @change="handleFilterChange"
      >
        <option v-if="selectedCategory === 'search'" value="relevance">B 站相关度</option>
        <option value="score">{{ scoreSortLabel }}</option>
        <option v-if="selectedCategory === 'search'" value="popularity">热度</option>
        <option value="view">播放量</option>
        <option value="time">发布时间</option>
      </select>

      <template v-if="selectedCategory === 'search'">
        <label for="video-duration">时长</label>
        <select
          id="video-duration"
          v-model="durationPreset"
          :disabled="loading"
          @change="handleFilterChange"
        >
          <option
            v-for="option in DURATION_OPTIONS"
            :key="option.value"
            :value="option.value"
          >
            {{ option.label }}
          </option>
        </select>
      </template>
    </template>

    <div v-if="selectedCategory !== 'all'" class="data-search">
      <Search :size="16" aria-hidden="true" />
      <label class="sr-only" for="overview-search">{{ searchPlaceholder }}</label>
      <input
        id="overview-search"
        v-model="searchQuery"
        type="search"
        :placeholder="searchPlaceholder"
        :disabled="loading"
      />
    </div>

    <button class="query-button" type="submit" :disabled="loading">
      <LoaderCircle v-if="loading" class="button-spinner" :size="15" aria-hidden="true" />
      <span>{{ submitButtonText }}</span>
    </button>
  </form>
</template>

<style scoped>
.query-button {
  gap: 6px;
}

.button-spinner {
  animation: overview-spin 0.85s linear infinite;
}

@keyframes overview-spin {
  from {
    transform: rotate(0deg);
  }
  to {
    transform: rotate(360deg);
  }
}
</style>
