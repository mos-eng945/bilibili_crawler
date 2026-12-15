<script setup>
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import {
  ArrowRight,
  Flame,
  MessageCircle,
  MessageSquare,
  Subtitles,
  Users,
  Video,
} from '@lucide/vue'
import { getVideos } from '@/api'
import { useOverviewStore } from '@/stores'

const overviewStore = useOverviewStore()
const totalVideos = ref(null)
const statsLoading = ref(false)
let statsRequest = null

const scopes = [
  {
    title: '视频信息',
    description: '标题、封面、简介、分区与播放、点赞、投币、收藏等公开互动快照。',
    icon: Video,
  },
  {
    title: '一级评论',
    description: '评论正文、发布时间、点赞、用户等级、IP 属地与图片地址；不含子评论正文。',
    icon: MessageSquare,
  },
  {
    title: '软字幕与 AI 字幕',
    description: '按分 P 和语言轨道保存字幕 JSON／SRT；不支持画面中的硬字幕。',
    icon: Subtitles,
  },
  {
    title: '弹幕数据',
    description: '弹幕内容、出现时间、发送时间与权重；受平台抽样限制，不保证全量弹幕。',
    icon: MessageCircle,
  },
  {
    title: '视频搜索与 UP 主',
    description: '按关键词获取公开搜索列表，以及 UP 主主页信息与公开投稿列表。',
    icon: Users,
  },
  {
    title: '热搜榜单',
    description: '采集 Bilibili 公开热搜榜单条目，辅助追踪近期热门议题。',
    icon: Flame,
  },
]

const workspaceModules = [
  {
    title: '全部视频',
    description: '按学习方向筛选，支持综合评分、播放量、发布时间排序与分页浏览。',
    to: { path: '/overview', query: { type: 'all' } },
  },
  {
    title: '学习推荐',
    description: '输入学习关键词，结合语义相关度、热度、弹幕情绪与评论质量自定义权重推荐。',
    to: { path: '/overview', query: { type: 'search' } },
  },
  {
    title: '视频与分析',
    description: '按 BV 号查看视频详情、一级评论、弹幕、字幕，以及评分与关键词分析结果。',
    to: { path: '/video' },
  },
]

const totalVideoText = computed(() => {
  if (statsLoading.value && totalVideos.value === null) {
    return '加载中…'
  }
  if (typeof totalVideos.value === 'number' && Number.isFinite(totalVideos.value)) {
    return `${totalVideos.value.toLocaleString('zh-CN')} 条`
  }
  return '—'
})

const categoryCountText = computed(() => {
  if (overviewStore.categoriesLoading && overviewStore.learningCategories.length === 0) {
    return '加载中…'
  }
  const count = overviewStore.learningCategories.length
  if (count > 0) {
    return `${count} 个方向`
  }
  return '—'
})

const serviceStatusText = computed(() => {
  if (statsLoading.value && totalVideos.value === null) {
    return '连接中…'
  }
  if (typeof totalVideos.value === 'number') {
    return '正常'
  }
  return '未连接'
})

async function loadWorkspaceStats() {
  if (statsRequest) {
    statsRequest.abort()
  }

  const request = new AbortController()
  statsRequest = request
  statsLoading.value = true

  try {
    const result = await getVideos({ page: 1, page_size: 1 }, { signal: request.signal })
    if (statsRequest === request && typeof result.total === 'number') {
      totalVideos.value = result.total
    }
  } catch {
    // 统计查询失败时保留占位符号，不影响介绍页浏览。
  } finally {
    if (statsRequest === request) {
      statsRequest = null
      statsLoading.value = false
    }
  }
}

onMounted(() => {
  overviewStore.loadCategories()
  loadWorkspaceStats()
})

onBeforeUnmount(() => {
  if (statsRequest) {
    statsRequest.abort()
    statsRequest = null
  }
})
</script>

<template>
  <div class="project-intro">
    <section class="intro">
      <div class="intro__copy">
        <h1>Bilibili 公开数据采集与分析</h1>
        <p class="intro__lead">
          面向 Bilibili 学习视频、一级评论、软字幕／AI 字幕、弹幕、搜索与热搜数据，
          提供分类浏览、多维权重推荐、单视频查询与评分分析。仅采集公开数据，不涉及私有信息。
        </p>
        <div class="intro__actions">
          <RouterLink class="intro__btn intro__btn--primary" :to="{ path: '/overview', query: { type: 'all' } }">
            <span>浏览全部视频</span>
            <ArrowRight :size="15" aria-hidden="true" />
          </RouterLink>
          <RouterLink class="intro__btn intro__btn--secondary" :to="{ path: '/overview', query: { type: 'search' } }">
            学习推荐
          </RouterLink>
        </div>
      </div>

      <aside class="dataset" aria-label="当前数据概览">
        <h2>数据库状态</h2>
        <dl class="dataset__list">
          <div>
            <dt>已收录视频</dt>
            <dd class="dataset__value--accent">{{ totalVideoText }}</dd>
          </div>
          <div>
            <dt>学习方向</dt>
            <dd class="dataset__value--cyan">{{ categoryCountText }}</dd>
          </div>
          <div>
            <dt>接口状态</dt>
            <dd>{{ serviceStatusText }}</dd>
          </div>
        </dl>
      </aside>
    </section>

    <section class="section">
      <h2>采集数据范围</h2>
      <div class="scope-grid">
        <article v-for="scope in scopes" :key="scope.title" class="scope-item">
          <div class="scope-item__icon">
            <component :is="scope.icon" :size="17" aria-hidden="true" />
          </div>
          <div>
            <h3>{{ scope.title }}</h3>
            <p>{{ scope.description }}</p>
          </div>
        </article>
      </div>
    </section>

    <section class="section">
      <h2>功能入口</h2>
      <div class="module-grid">
        <RouterLink
          v-for="item in workspaceModules"
          :key="item.title"
          :to="item.to"
          class="module-item"
        >
          <div class="module-item__head">
            <h3>{{ item.title }}</h3>
            <ArrowRight class="module-item__arrow" :size="15" aria-hidden="true" />
          </div>
          <p>{{ item.description }}</p>
        </RouterLink>
      </div>
    </section>

    <section class="project-note">
      <div>
        <span class="project-note__title">数据来源</span>
        <p>视频信息 · 一级评论 · 软字幕／AI 字幕 · 弹幕 · 视频搜索与 UP 主 · 热搜榜单</p>
      </div>
      <div>
        <span class="project-note__title">处理方式</span>
        <p>公开数据入库后，结合文本分析、语义向量与分类评分模型提供检索与推荐。</p>
      </div>
    </section>
  </div>
</template>

<style scoped>
.project-intro {
  display: flex;
  flex-direction: column;
  gap: 26px;
}

.intro {
  display: grid;
  grid-template-columns: minmax(0, 1.5fr) minmax(250px, 0.65fr);
  gap: 32px;
  align-items: center;
  padding: 32px 36px;
  background: linear-gradient(135deg, #fff8fa 0%, #ffffff 55%, #f5fbff 100%);
  border: 1px solid var(--border);
  border-radius: var(--radius-xl);
  box-shadow: var(--shadow-card);
}

.intro h1 {
  margin: 0;
  color: var(--text-strong);
  font-size: 30px;
  font-weight: 800;
  letter-spacing: -0.02em;
  line-height: 1.25;
}

.intro__lead {
  max-width: 680px;
  margin: 14px 0 0;
  color: var(--text-muted);
  font-size: 14px;
  line-height: 1.75;
}

.intro__actions {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
  margin-top: 22px;
}

.intro__btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 38px;
  padding: 0 18px;
  font-size: 13px;
  font-weight: 600;
  text-decoration: none;
  border-radius: var(--radius);
  transition: background-color 0.14s ease, border-color 0.14s ease, color 0.14s ease;
}

.intro__btn--primary {
  color: #ffffff;
  background: var(--accent);
  border: 1px solid var(--accent);
  box-shadow: var(--shadow-accent);
}

.intro__btn--primary:hover {
  background: var(--accent-strong);
  border-color: var(--accent-strong);
}

.intro__btn--secondary {
  color: var(--text-strong);
  background: var(--surface);
  border: 1px solid var(--border-strong);
}

.intro__btn--secondary:hover {
  color: var(--accent-strong);
  border-color: var(--accent-border);
  background: var(--accent-soft);
}

.dataset {
  padding: 18px 20px;
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: var(--radius-lg);
  box-shadow: var(--shadow-sm);
}

.dataset h2 {
  margin: 0 0 10px;
  color: var(--text-strong);
  font-size: 13px;
  font-weight: 700;
}

.dataset__list {
  margin: 0;
}

.dataset__list div {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: 10px 0;
  border-top: 1px solid var(--border);
}

.dataset__list dt {
  color: var(--text-muted);
  font-size: 12px;
}

.dataset__list dd {
  margin: 0;
  color: var(--text-strong);
  font-size: 13px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}

.dataset__value--accent {
  color: var(--accent-strong);
}

.dataset__value--cyan {
  color: var(--cyan-strong);
}

.section h2 {
  margin: 0 0 14px;
  color: var(--text-strong);
  font-size: 17px;
  font-weight: 700;
}

.scope-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 14px;
}

.scope-item {
  display: grid;
  grid-template-columns: 38px minmax(0, 1fr);
  gap: 14px;
  padding: 18px 20px;
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: var(--radius-lg);
  box-shadow: var(--shadow-card);
}

.scope-item__icon {
  display: grid;
  place-items: center;
  width: 38px;
  height: 38px;
  color: var(--accent-strong);
  background: var(--accent-soft);
  border: 1px solid var(--accent-border);
  border-radius: 10px;
}

.scope-item:nth-child(even) .scope-item__icon {
  color: var(--cyan-strong);
  background: var(--cyan-soft);
  border-color: var(--cyan-border);
}

.scope-item h3,
.module-item h3 {
  margin: 0;
  color: var(--text-strong);
  font-size: 14px;
  font-weight: 700;
}

.scope-item p,
.module-item p {
  margin: 6px 0 0;
  color: var(--text-muted);
  font-size: 13px;
  line-height: 1.65;
}

.module-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 14px;
}

.module-item {
  display: block;
  padding: 18px 20px;
  color: inherit;
  text-decoration: none;
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: var(--radius-lg);
  box-shadow: var(--shadow-card);
  transition: border-color 0.14s ease, box-shadow 0.14s ease;
}

.module-item:hover {
  border-color: var(--accent-border);
  box-shadow: var(--shadow-card-hover);
}

.module-item__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.module-item__arrow {
  color: var(--text-faint);
  transition: color 0.14s ease, transform 0.14s ease;
}

.module-item:hover .module-item__arrow {
  color: var(--accent-strong);
  transform: translateX(2px);
}

.project-note {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 24px;
  padding: 18px 22px;
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: var(--radius-lg);
  box-shadow: var(--shadow-card);
}

.project-note__title {
  display: inline-block;
  color: var(--text-muted);
  font-size: 12px;
  font-weight: 700;
}

.project-note p {
  margin: 6px 0 0;
  color: var(--text);
  font-size: 13px;
  line-height: 1.6;
}

@media (max-width: 1024px) {
  .intro {
    grid-template-columns: minmax(0, 1fr);
    padding: 24px;
  }

  .scope-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

@media (max-width: 760px) {
  .scope-grid,
  .module-grid,
  .project-note {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
