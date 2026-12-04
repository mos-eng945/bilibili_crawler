<script setup>
import AccountMenu from '@/components/AccountMenu.vue'
</script>

<template>
  <header class="topbar">
    <RouterLink class="brand" to="/overview">
      <img class="brand__mark" src="@/assets/brand.svg" alt="" width="34" height="34" />
      <div class="brand__text">
        <strong>Bilibili 数据分析台</strong>
        <span>Analysis workspace</span>
      </div>
    </RouterLink>

    <AccountMenu />
  </header>
</template>

<style scoped>
.topbar {
  position: sticky;
  top: 0;
  z-index: 20;
  display: flex;
  align-items: center;
  justify-content: space-between;
  height: 64px;
  padding: 0 24px;
  background: rgba(255, 255, 255, 0.84);
  backdrop-filter: blur(14px);
  border-bottom: 1px solid var(--index-border);
  box-shadow: 0 1px 3px rgba(15, 23, 42, 0.03);
}

/* 顶栏樱花粉到天空青细彩带，强化 Bilibili 品牌辨识度 */
.topbar::before {
  position: absolute;
  top: 0;
  right: 0;
  left: 0;
  height: 2px;
  background: var(--brand-stripe);
  content: '';
}

.brand {
  display: flex;
  align-items: center;
  gap: 12px;
  min-width: 0;
  color: inherit;
  text-decoration: none;
  transition: opacity 0.15s ease;
}

.brand:hover {
  opacity: 0.88;
}

.brand__mark {
  display: block;
  flex: none;
  filter: drop-shadow(0 3px 8px rgba(251, 114, 153, 0.28));
}

.brand__text {
  display: flex;
  flex-direction: column;
  min-width: 0;
}

.brand__text strong {
  overflow: hidden;
  color: var(--index-text);
  font-size: 15px;
  font-weight: 700;
  letter-spacing: -0.015em;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.brand__text span {
  color: var(--index-faint);
  font-size: 10px;
  font-weight: 600;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  line-height: 1.3;
}

@media (max-width: 760px) {
  .topbar {
    height: 58px;
    padding: 0 16px;
  }

  .brand__text span {
    display: none;
  }
}
</style>
