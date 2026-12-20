<script setup>
import { computed } from 'vue'

const props = defineProps({
  upInfo: {
    type: Object,
    required: true,
  },
})

const normalizedMid = computed(() => {
  if (props.upInfo.mid === null || props.upInfo.mid === undefined) {
    return ''
  }
  return String(props.upInfo.mid).trim()
})

const spaceUrl = computed(() => {
  if (!normalizedMid.value) {
    return ''
  }
  return `https://space.bilibili.com/${normalizedMid.value}`
})

const normalizedFaceUrl = computed(() => {
  if (!props.upInfo.faceUrl) {
    return ''
  }
  const url = String(props.upInfo.faceUrl).trim()
  if (!url) {
    return ''
  }
  if (url.startsWith('//')) {
    return `https:${url}`
  }
  if (url.startsWith('http://')) {
    return `https://${url.slice(7)}`
  }
  return url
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
    <div class="up-card__body">
      <h2 class="up-card__name">{{ displayName }}</h2>
      <dl class="up-card__stats">
        <div>
          <dt>MID</dt>
          <dd>{{ normalizedMid || '—' }}</dd>
        </div>
        <div>
          <dt>粉丝数</dt>
          <dd>{{ followerText }}</dd>
        </div>
        <div>
          <dt>已收录视频</dt>
          <dd>{{ videoCountText }}</dd>
        </div>
        <div v-if="spaceUrl">
          <dt>主页地址</dt>
          <dd>
            <a
              class="up-card__link"
              :href="spaceUrl"
              target="_blank"
              rel="noopener noreferrer"
            >
              {{ spaceUrl }}
            </a>
          </dd>
        </div>
        <div v-if="normalizedFaceUrl">
          <dt>头像地址</dt>
          <dd>
            <a
              class="up-card__link"
              :href="normalizedFaceUrl"
              target="_blank"
              rel="noopener noreferrer"
            >
              {{ normalizedFaceUrl }}
            </a>
          </dd>
        </div>
      </dl>
    </div>
  </article>
</template>

<style scoped>
.up-card {
  display: flex;
  align-items: center;
  padding: 16px 20px;
  background: var(--index-panel, #ffffff);
  border: 1px solid var(--index-border, rgba(15, 23, 42, 0.08));
  border-radius: 14px;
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
  min-width: 0;
}

.up-card__stats dt {
  flex: none;
  color: var(--index-muted, #64748b);
  font-size: 12px;
}

.up-card__stats dd {
  margin: 0;
  color: var(--index-text, #0f172a);
  font-size: 13px;
  font-weight: 600;
  overflow-wrap: anywhere;
}

.up-card__link {
  color: var(--accent-strong, #e14d79);
  text-decoration: none;
}

.up-card__link:hover {
  text-decoration: underline;
}

@media (max-width: 760px) {
  .up-card {
    padding: 14px 16px;
  }

  .up-card__name {
    font-size: 16px;
  }

  .up-card__stats {
    gap: 10px 16px;
  }

  .up-card__stats > div {
    flex-direction: column;
    gap: 2px;
  }
}
</style>
