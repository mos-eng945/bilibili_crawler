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
  background: var(--index-panel);
  border-bottom: 1px solid var(--index-border);
}

.brand {
  display: flex;
  align-items: center;
  gap: 11px;
  min-width: 0;
  color: inherit;
  text-decoration: none;
}

.brand__mark {
  display: block;
  flex: none;
}

.brand__text {
  display: flex;
  flex-direction: column;
  min-width: 0;
}

.brand__text strong {
  overflow: hidden;
  color: var(--index-text);
  font-size: 14px;
  font-weight: 650;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.brand__text span {
  color: var(--index-faint);
  font-size: 10px;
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
