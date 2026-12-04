<script setup>
import { Flame, FolderOpen, MessageCircle, MessageSquare, Users, Video } from '@lucide/vue'

const scopes = [
  {
    title: '视频信息',
    description: '标题、封面、简介、分区与播放、点赞、投币、收藏等互动快照。',
    icon: Video,
  },
  {
    title: '一级评论',
    description: '评论正文、发布时间、点赞、用户等级、IP 属地与图片地址；暂不含子评论正文。',
    icon: MessageSquare,
  },
  {
    title: '软字幕与 AI 字幕',
    description: '按分 P 和语言轨道保存字幕 JSON／SRT；画面中的硬字幕暂不支持。',
    icon: MessageCircle,
  },
  {
    title: '弹幕数据',
    description: '弹幕内容、出现时间、发送时间与权重；实际数量以平台返回为准(可能有延迟,因为字幕是从字幕随机抽取的,实际上并不完整)。',
    icon: MessageCircle,
  },
  {
    title: ' UP 主',
    description: 'UP 主基本信息、公开视频、',
    icon: Users,
  },
  {
    title: '视频搜索与热搜榜单',
    description: '关键词搜索结果,分区、标签与互动数据。热搜排名、展示词、关键词热度，以及各热搜词的关联视频。',
    icon: Flame,
  },
]

const analysisViews = [
  {
    index: '01',
    title: '数据总览',
    description: '集中查看数据集规模、时间范围和核心互动指标。',
  },
  {
    index: '02',
    title: '趋势分析',
    description: '观察评论、弹幕和互动数据随时间发生的变化。',
  },
  {
    index: '03',
    title: '内容对比',
    description: '对比视频、关键词和 UP 主之间的数据表现差异。',
  },
]
</script>

<template>
  <div class="project-intro">
    <section class="intro">
      <div class="intro__copy">
        <p class="eyebrow">项目介绍</p>
        <h1>对bilibili可视的数据，<br />进行采集并分析。</h1>
        <p class="intro__lead">
          面向 Bilibili 视频、一级评论、字幕、弹幕、搜索与热搜数据，提供统一的查看、筛选与对比入口。
          只对公开的数据进行采集和分析,不爬取任何私有数据。
        </p>
      </div>

      <aside class="dataset" aria-label="当前工作区状态">
        <div class="dataset__heading">
          <FolderOpen :size="17" aria-hidden="true" />
          <span>当前工作区</span>
        </div>
        <dl class="dataset__list">
          <div>
            <dt>数据集</dt>
            <dd>尚未载入</dd>
          </div>
          <div>
            <dt>数据时间</dt>
            <dd>—</dd>
          </div>
          <div>
            <dt>文件状态</dt>
            <dd>等待导入</dd>
          </div>
        </dl>
      </aside>
    </section>

    <section class="section">
      <div class="section__heading">
        <h2>爬取的数据范围</h2>
        <span>01 / Scope</span>
      </div>
      <div class="scope-grid">
        <article v-for="scope in scopes" :key="scope.title" class="scope-item">
          <div class="scope-item__icon">
            <component :is="scope.icon" :size="18" aria-hidden="true" />
          </div>
          <div>
            <h3>{{ scope.title }}</h3>
            <p>{{ scope.description }}</p>
          </div>
        </article>
      </div>
    </section>

    <section class="section">
      <div class="section__heading">
        <h2>分析视图</h2>
        <span>02 / Analysis</span>
      </div>
      <div class="analysis-grid">
        <article v-for="view in analysisViews" :key="view.index" class="analysis-item">
          <span class="analysis-item__index">{{ view.index }}</span>
          <div>
            <h3>{{ view.title }}</h3>
            <p>{{ view.description }}</p>
          </div>
        </article>
      </div>
    </section>

    <section class="project-note">
      <div>
        <span class="project-note__title">数据来源</span>
        <p>视频 · 一级评论 · 软字幕／AI 字幕 · 弹幕 · 视频搜索 · UP 主视频 · 热搜榜单</p>
      </div>
      <div>
        <span class="project-note__title">处理方式</span>
        <p>读取本地采集结果，保持原始文件不变。</p>
      </div>
    </section>
  </div>
</template>

<style scoped>
.project-intro {
  --overview-border: var(--border, rgba(15, 23, 42, 0.08));
  --overview-surface: var(--surface, #ffffff);
  --overview-text: var(--text-strong, #0f172a);
  --overview-muted: var(--text-muted, #64748b);
  --overview-faint: var(--text-faint, #94a3b8);
  --overview-accent: var(--accent, #fb7299);
}

/* 顶部编辑部风格主视觉卡片 */
.intro {
  position: relative;
  display: grid;
  grid-template-columns: minmax(0, 1.4fr) minmax(270px, 0.68fr);
  gap: 44px;
  align-items: center;
  padding: 40px 42px;
  overflow: hidden;
  background:
    radial-gradient(circle at 8% 12%, rgba(251, 114, 153, 0.14), transparent 44%),
    radial-gradient(circle at 92% 85%, rgba(0, 174, 236, 0.12), transparent 44%),
    var(--overview-surface);
  border: 1px solid var(--overview-border);
  border-radius: 22px;
  box-shadow: var(--shadow-card);
}

.intro::before {
  position: absolute;
  top: 0;
  right: 0;
  left: 0;
  height: 3px;
  background: var(--brand-stripe);
  content: '';
}

.eyebrow {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  margin: 0 0 18px;
  padding: 5px 12px;
  color: var(--accent-strong);
  font-size: 12px;
  font-weight: 700;
  letter-spacing: 0.03em;
  background: var(--accent-soft);
  border: 1px solid var(--accent-border);
  border-radius: 999px;
}

.eyebrow::before {
  width: 6px;
  height: 6px;
  background: var(--accent);
  border-radius: 50%;
  box-shadow: 0 0 0 3px rgba(251, 114, 153, 0.22);
  content: '';
}

.intro h1 {
  max-width: 680px;
  margin: 0;
  color: var(--overview-text);
  font-size: 46px;
  font-weight: 800;
  letter-spacing: -0.03em;
  line-height: 1.18;
}

.intro__lead {
  max-width: 620px;
  margin: 18px 0 0;
  color: var(--overview-muted);
  font-size: 15px;
  line-height: 1.8;
}

.dataset {
  padding: 22px 24px;
  background: rgba(255, 255, 255, 0.86);
  backdrop-filter: blur(12px);
  border: 1px solid rgba(15, 23, 42, 0.08);
  border-radius: 16px;
  box-shadow: 0 10px 28px -8px rgba(15, 23, 42, 0.08);
}

.dataset__heading {
  display: flex;
  align-items: center;
  gap: 9px;
  padding-bottom: 14px;
  color: var(--overview-text);
  font-size: 13px;
  font-weight: 700;
}

.dataset__heading svg {
  color: var(--overview-accent);
}

.dataset__list {
  margin: 0;
}

.dataset__list div {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: 12px 0;
  border-top: 1px solid rgba(15, 23, 42, 0.06);
}

.dataset__list dt {
  color: var(--overview-faint);
  font-size: 12px;
  font-weight: 500;
}

.dataset__list dd {
  margin: 0;
  color: var(--overview-text);
  font-size: 12px;
  font-weight: 600;
  text-align: right;
}

.section {
  margin-top: 44px;
}

.section__heading {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 24px;
  margin-bottom: 20px;
}

.section__heading h2 {
  margin: 0;
  color: var(--overview-text);
  font-size: 20px;
  font-weight: 800;
  letter-spacing: -0.02em;
}

.section__heading span {
  padding: 4px 10px;
  color: var(--overview-faint);
  font-size: 11px;
  font-weight: 700;
  letter-spacing: 0.06em;
  text-transform: uppercase;
  background: var(--overview-surface);
  border: 1px solid var(--overview-border);
  border-radius: 999px;
}

/* Bento 卡片网格 */
.scope-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 16px;
}

.scope-item {
  display: grid;
  grid-template-columns: 44px minmax(0, 1fr);
  gap: 16px;
  padding: 22px 24px;
  background: var(--overview-surface);
  border: 1px solid var(--overview-border);
  border-radius: 16px;
  box-shadow: var(--shadow-card);
  transition: transform 0.18s ease, box-shadow 0.18s ease, border-color 0.18s ease;
}

.scope-item:hover {
  transform: translateY(-2px);
  border-color: var(--accent-border);
  box-shadow: var(--shadow-card-hover);
}

.scope-item__icon {
  display: grid;
  place-items: center;
  width: 44px;
  height: 44px;
  color: var(--accent-strong);
  background: var(--accent-soft);
  border: 1px solid var(--accent-border);
  border-radius: 12px;
}

/* 偶数项采用天空青图标徽章，呼应双色体系 */
.scope-item:nth-child(even) .scope-item__icon {
  color: var(--cyan-strong);
  background: var(--cyan-soft);
  border-color: var(--cyan-border);
}

.scope-item:nth-child(even):hover {
  border-color: var(--cyan-border);
}

.scope-item h3,
.analysis-item h3 {
  margin: 0;
  color: var(--overview-text);
  font-size: 15px;
  font-weight: 700;
}

.scope-item p,
.analysis-item p {
  margin: 8px 0 0;
  color: var(--overview-muted);
  font-size: 13px;
  line-height: 1.7;
}

/* 分析视图三列卡片 */
.analysis-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 16px;
}

.analysis-item {
  position: relative;
  display: flex;
  flex-direction: column;
  gap: 14px;
  padding: 24px;
  overflow: hidden;
  background: var(--overview-surface);
  border: 1px solid var(--overview-border);
  border-radius: 16px;
  box-shadow: var(--shadow-card);
  transition: transform 0.18s ease, box-shadow 0.18s ease, border-color 0.18s ease;
}

.analysis-item:hover {
  transform: translateY(-2px);
  border-color: var(--accent-border);
  box-shadow: var(--shadow-card-hover);
}

.analysis-item__index {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 38px;
  height: 26px;
  color: var(--accent-strong);
  font-size: 12px;
  font-weight: 800;
  font-variant-numeric: tabular-nums;
  background: var(--accent-soft);
  border: 1px solid var(--accent-border);
  border-radius: 999px;
}

.analysis-item:nth-child(2) .analysis-item__index {
  color: var(--cyan-strong);
  background: var(--cyan-soft);
  border-color: var(--cyan-border);
}

.project-note {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 32px;
  margin-top: 36px;
  padding: 24px 28px;
  background: var(--overview-surface);
  border: 1px solid var(--overview-border);
  border-radius: 16px;
  box-shadow: var(--shadow-card);
}

.project-note__title {
  display: inline-block;
  color: var(--overview-faint);
  font-size: 11px;
  font-weight: 700;
  letter-spacing: 0.05em;
  text-transform: uppercase;
}

.project-note p {
  margin: 8px 0 0;
  color: var(--overview-muted);
  font-size: 13px;
  line-height: 1.65;
}

@media (max-width: 1024px) {
  .intro {
    grid-template-columns: minmax(0, 1fr) 260px;
    gap: 28px;
    padding: 32px;
  }

  .intro h1 {
    font-size: 38px;
  }
}

@media (max-width: 760px) {
  .intro {
    grid-template-columns: minmax(0, 1fr);
    gap: 24px;
    padding: 24px 20px;
  }

  .intro h1 {
    font-size: 32px;
  }

  .intro__lead {
    margin-top: 14px;
  }

  .scope-grid,
  .analysis-grid,
  .project-note {
    grid-template-columns: minmax(0, 1fr);
  }

  .project-note {
    gap: 20px;
    padding: 20px;
  }
}

@media (max-width: 480px) {
  .intro h1 {
    font-size: 28px;
  }

  .section {
    margin-top: 36px;
  }

  .scope-item {
    grid-template-columns: 38px minmax(0, 1fr);
    gap: 12px;
    padding: 18px;
  }

  .scope-item__icon {
    width: 38px;
    height: 38px;
  }
}
</style>
