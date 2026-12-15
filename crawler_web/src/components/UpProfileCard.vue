<script setup>
import { computed, ref, watch } from 'vue'
import brandImage from '@/assets/brand.svg'
import MediaPreviewDialog from '@/components/MediaPreviewDialog.vue'

const props = defineProps({
  upInfo: {
    type: Object,
    required: true,
  },
})

const avatarFailed = ref(false)
const previewOpen = ref(false)

watch(
  () => props.upInfo.faceUrl,
  () => {
    avatarFailed.value = false
  },
)

const avatarSource = computed(() => {
  if (!avatarFailed.value && props.upInfo.faceUrl) {
    return props.upInfo.faceUrl
  }
  return brandImage
})

const displayName = computed(() => {
  if (props.upInfo.upName) {
    return props.upInfo.upName
  }
  return '未知 UP 主'
})

const followerText = computed(() => {
  const count = props.upInfo.followerCount
  if (typeof count === 'number' && Number.isFinite(count)) {
    return count.toLocaleString('zh-CN')
  }
  return '—'
})

const videoCountText = computed(() => {
  const count = props.upInfo.videoCount
  if (typeof count === 'number' && Number.isFinite(count)) {
    return String(count)
  }
  return '—'
})
</script>

<template>
  <article class="up-card" aria-label="UP 主信息">
    <button
      class="up-card__avatar"
      type="button"
      :aria-label="'查看 ' + displayName + ' 头像与地址'"
      title="点击查看头像与地址"
      @click="previewOpen = true"
    >
      <img
        :src="avatarSource"
        :alt="displayName + ' 头像'"
        width="64"
        height="64"
        loading="lazy"
        decoding="async"
        referrerpolicy="no-referrer"
        @error="avatarFailed = true"
      />
    </button>

    <div class="up-card__body">
      <h2 class="up-card__name">{{ displayName }}</h2>
      <dl class="up-card__stats">
        <div>
          <dt>MID</dt>
          <dd>{{ upInfo.mid }}</dd>
        </div>
        <div>
          <dt>粉丝数</dt>
          <dd>{{ followerText }}</dd>
        </div>
        <div>
          <dt>已收录视频</dt>
          <dd>{{ videoCountText }}</dd>
        </div>
      </dl>
    </div>

    <MediaPreviewDialog
      v-if="previewOpen"
      :open="previewOpen"
      :title="displayName + ' 头像'"
      :src="upInfo.faceUrl || ''"
      :alt="displayName + ' 头像'"
      @close="previewOpen = false"
    />
  </article>
</template>

<style scoped>
.up-card {
  display: flex;
  align-items: center;
  gap: 18px;
  padding: 16px 20px;
  background: var(--index-panel, #ffffff);
  border: 1px solid var(--index-border, rgba(15, 23, 42, 0.08));
  border-radius: 14px;
}

.up-card__avatar {
  flex: none;
  width: 64px;
  height: 64px;
  padding: 0;
  overflow: hidden;
  background: var(--accent-soft, #fff1f5);
  border: 2px solid var(--index-border, rgba(15, 23, 42, 0.08));
  border-radius: 50%;
  cursor: pointer;
  transition: transform 0.16s ease, border-color 0.16s ease;
}

.up-card__avatar:hover {
  transform: scale(1.04);
  border-color: var(--index-accent, #fb7299);
}

.up-card__avatar img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.up-card__body {
  min-width: 0;
  flex: 1 1 auto;
}

.up-card__name {
  margin: 0 0 8px;
  color: var(--index-text, #0f172a);
  font-size: 17px;
  font-weight: 700;
  line-height: 1.3;
}

.up-card__stats {
  display: flex;
  flex-wrap: wrap;
  gap: 12px 24px;
  margin: 0;
}

.up-card__stats > div {
  display: flex;
  align-items: baseline;
  gap: 6px;
}

.up-card__stats dt {
  color: var(--index-muted, #64748b);
  font-size: 12px;
}

.up-card__stats dd {
  margin: 0;
  color: var(--index-text, #0f172a);
  font-size: 13px;
  font-weight: 600;
}
</style>
