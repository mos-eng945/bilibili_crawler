<script setup>
defineProps({
  title: { type: String, required: true },
  description: { type: String, required: true },
  icon: { type: [Object, Function], required: true },
})
</script>

<template>
  <section class="placeholder">
    <p class="placeholder__eyebrow">工作区</p>
    <div class="placeholder__heading">
      <div class="placeholder__icon">
        <component :is="icon" :size="21" aria-hidden="true" />
      </div>
      <h1>{{ title }}</h1>
    </div>
    <p class="placeholder__description">{{ description }}</p>

    <div class="placeholder__empty">
      <strong>暂无数据</strong>
      <span>导入采集结果后显示内容。</span>
    </div>
  </section>
</template>

<style scoped>
.placeholder {
  min-height: calc(100vh - 250px);
}

.placeholder__eyebrow {
  display: inline-flex;
  align-items: center;
  margin: 0 0 16px;
  padding: 4px 12px;
  color: var(--accent-strong);
  font-size: 12px;
  font-weight: 700;
  background: var(--accent-soft);
  border: 1px solid var(--accent-border);
  border-radius: 999px;
}

.placeholder__heading {
  display: flex;
  align-items: center;
  gap: 14px;
}

.placeholder__icon {
  display: grid;
  place-items: center;
  width: 48px;
  height: 48px;
  color: var(--accent-strong);
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: 14px;
  box-shadow: var(--shadow-card);
}

.placeholder h1 {
  margin: 0;
  color: var(--text-strong);
  font-size: 34px;
  font-weight: 800;
  letter-spacing: -0.025em;
  line-height: 1.2;
}

.placeholder__description {
  max-width: 620px;
  margin: 14px 0 0;
  color: var(--text-muted);
  font-size: 14px;
  line-height: 1.8;
}

.placeholder__empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  min-height: 280px;
  margin-top: 32px;
  color: var(--text-faint);
  background: var(--surface);
  border: 1px dashed var(--border-strong);
  border-radius: 18px;
  box-shadow: var(--shadow-card);
}

.placeholder__empty strong {
  color: var(--text-strong);
  font-size: 15px;
  font-weight: 700;
}

.placeholder__empty span {
  margin-top: 8px;
  font-size: 13px;
}

@media (max-width: 760px) {
  .placeholder h1 {
    font-size: 28px;
  }

  .placeholder__empty {
    min-height: 220px;
    margin-top: 24px;
  }
}
</style>
