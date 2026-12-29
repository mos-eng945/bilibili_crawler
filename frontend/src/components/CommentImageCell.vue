<script setup>
import { computed, ref, watch } from 'vue'
import MediaPreviewDialog from '@/components/MediaPreviewDialog.vue'

const props = defineProps({
  urls: {
    type: [String, Array],
    default: '',
  },
  author: {
    type: String,
    default: '',
  },
})

const activeIndex = ref(-1)

function normalizeImageUrl(rawUrl) {
  if (typeof rawUrl !== 'string') {
    return ''
  }
  const trimmed = rawUrl.trim()
  if (!trimmed) {
    return ''
  }
  if (trimmed.startsWith('//')) {
    return `https:${trimmed}`
  }
  if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) {
    return trimmed
  }
  return ''
}

const imageList = computed(() => {
  let rawItems = []
  if (Array.isArray(props.urls)) {
    rawItems = props.urls
  } else if (typeof props.urls === 'string' && props.urls.trim()) {
    // 评论图片在后端/采集器中以竖线分隔，同时兼容逗号和空白字符。
    rawItems = props.urls.split(/[|,\s]+/)
  }

  const normalized = []
  for (const item of rawItems) {
    const url = normalizeImageUrl(item)
    if (url) {
      normalized.push(url)
    }
  }
  return normalized
})

const previewOpen = computed(() => {
  return activeIndex.value >= 0 && activeIndex.value < imageList.value.length
})

const activeSrc = computed(() => {
  if (!previewOpen.value) {
    return ''
  }
  return imageList.value[activeIndex.value]
})

const previewTitle = computed(() => {
  let prefix = '评论图片'
  if (props.author && props.author.trim()) {
    prefix = `${props.author.trim()} - 评论图片`
  }
  if (imageList.value.length > 1 && previewOpen.value) {
    return `${prefix}（${activeIndex.value + 1}/${imageList.value.length}）`
  }
  return prefix
})

function openPreview(index) {
  activeIndex.value = index
}

function closePreview() {
  activeIndex.value = -1
}

function getButtonLabel(index) {
  if (imageList.value.length > 1) {
    return `查看图片 ${index + 1}`
  }
  return '查看图片'
}

watch(
  () => props.urls,
  () => {
    activeIndex.value = -1
  },
)
</script>

<template>
  <div v-if="imageList.length > 0" class="comment-image-cell">
    <button
      v-for="(src, index) in imageList"
      :key="src + '-' + index"
      class="comment-image-trigger"
      type="button"
      title="点击查看图片与地址"
      @click="openPreview(index)"
    >
      {{ getButtonLabel(index) }}
    </button>

    <MediaPreviewDialog
      v-if="previewOpen"
      :open="previewOpen"
      :title="previewTitle"
      :src="activeSrc"
      :alt="previewTitle"
      @close="closePreview"
    />
  </div>
  <span v-else>—</span>
</template>

<style scoped>
.comment-image-cell {
  display: inline-flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
}

.comment-image-trigger {
  display: inline-flex;
  align-items: center;
  height: 28px;
  padding: 0 10px;
  color: var(--overview-accent-strong, #e14d79);
  font-size: 12px;
  font-weight: 600;
  white-space: nowrap;
  background: var(--overview-accent-soft, #fff1f5);
  border: 1px solid var(--overview-accent-border, #fecdd9);
  border-radius: 7px;
  cursor: pointer;
  transition: background-color 0.14s ease, border-color 0.14s ease;
}

.comment-image-trigger:hover {
  background: #ffe4ec;
  border-color: var(--overview-accent, #fb7299);
}
</style>
