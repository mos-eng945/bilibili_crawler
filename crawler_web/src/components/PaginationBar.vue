<script setup>
defineProps({
  page: { type: Number, required: true },
  hasMore: { type: Boolean, default: false },
  totalCount: { type: Number, default: null },
  showPagination: { type: Boolean, default: true },
  loading: { type: Boolean, default: false },
})

defineEmits(['change'])
</script>

<template>
  <footer class="result-footer">
    <span v-if="totalCount !== null && totalCount !== undefined" role="status">
      共 {{ totalCount }} 条
    </span>
    <template v-if="showPagination">
      <button type="button" :disabled="loading || page === 1" @click="$emit('change', page - 1)">
        上一页
      </button>
      <span>第 {{ page }} 页</span>
      <button type="button" :disabled="loading || !hasMore" @click="$emit('change', page + 1)">
        下一页
      </button>
    </template>
  </footer>
</template>

<style scoped src="@/assets/data-query.css"></style>
