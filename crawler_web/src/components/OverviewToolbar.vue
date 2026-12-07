<script setup>
import { Search } from '@lucide/vue'

// 筛选条件由父页面双向绑定，本组件只负责展示工具栏控件和触发查询。
const categoryId = defineModel('categoryId', { type: String, default: '' })
const sortBy = defineModel('sortBy', { type: String, default: 'score' })
const searchQuery = defineModel('searchQuery', { type: String, default: '' })

defineProps({
  selectedCategory: { type: String, required: true },
  learningCategories: { type: Array, default: () => [] },
  searchPlaceholder: { type: String, default: '' },
  loading: { type: Boolean, default: false },
  categoriesLoading: { type: Boolean, default: false },
})

defineEmits(['submit'])
</script>

<template>
  <form class="overview-toolbar query-controls" role="search" @submit.prevent="$emit('submit')">
    <template v-if="selectedCategory !== 'up'">
      <label for="learning-category">学习方向</label>
      <select id="learning-category" v-model="categoryId" :disabled="loading || categoriesLoading">
        <option value="">全部方向</option>
        <option v-for="category in learningCategories" :key="category.id" :value="category.id">
          {{ category.name }}
        </option>
      </select>

      <label for="video-sort">排序</label>
      <select id="video-sort" v-model="sortBy" :disabled="loading">
        <option v-if="selectedCategory === 'search'" value="relevance">相关度</option>
        <option value="score">{{ selectedCategory === 'search' ? '综合评分' : '评分' }}</option>
        <option value="view">播放量</option>
        <option value="time">发布时间</option>
      </select>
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

    <button class="query-button" type="submit" :disabled="loading">查询</button>
  </form>
</template>

<style scoped src="@/assets/data-query.css"></style>
