<script setup>
import { computed, ref, watch } from 'vue'
import MediaPreviewDialog from '@/components/MediaPreviewDialog.vue'

const props = defineProps({
  src: {
    type: String,
    default: '',
  },
  title: {
    type: String,
    default: '视频封面',
  },
})

const imageFailed = ref(false)
const previewOpen = ref(false)

const normalizedSrc = computed(() => {
  if (!props.src) {
    return ''
  }
  return String(props.src).trim()
})

watch(
  () => props.src,
  () => {
    imageFailed.value = false
  },
)
</script>

<template>
  <template v-if="normalizedSrc">
    <button
      class="cover-thumb"
      type="button"
      :aria-label="'查看封面与地址：' + title"
      title="点击查看封面与地址"
      @click="previewOpen = true"
    >
      <img
        v-if="!imageFailed"
        :src="normalizedSrc"
        :alt="title"
        width="80"
        height="50"
        loading="lazy"
        decoding="async"
        referrerpolicy="no-referrer"
        @error="imageFailed = true"
      />
      <span v-else class="cover-thumb__fallback">查看地址</span>
    </button>

    <MediaPreviewDialog
      v-if="previewOpen"
      :open="previewOpen"
      :title="title + ' - 视频封面'"
      :src="normalizedSrc"
      :alt="title"
      @close="previewOpen = false"
    />
  </template>
  <span v-else>—</span>
</template>

<style scoped>
.cover-thumb {
  display: inline-grid;
  place-items: center;
  width: 80px;
  height: 50px;
  padding: 0;
  overflow: hidden;
  background: var(--bg, #f5f7fc);
  border: 1px solid var(--border, rgba(15, 23, 42, 0.1));
  border-radius: 7px;
  cursor: pointer;
  transition: transform 0.16s ease, border-color 0.16s ease, box-shadow 0.16s ease;
}

.cover-thumb:hover {
  transform: scale(1.04);
  border-color: var(--accent, #fb7299);
  box-shadow: 0 4px 12px rgba(251, 114, 153, 0.18);
}

.cover-thumb img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.cover-thumb__fallback {
  padding: 0 4px;
  color: var(--text-muted, #64748b);
  font-size: 11px;
}
</style>
