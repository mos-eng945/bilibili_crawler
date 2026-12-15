<script setup>
import AccountMenu from '@/components/AccountMenu.vue'
import SidebarNavigation from '@/components/layout/SidebarNavigation.vue'
</script>

<template>
  <header class="topbar">
    <RouterLink class="brand" to="/project">
      <img class="brand__mark" src="@/assets/brand.svg" alt="" width="30" height="30" />
      <div class="brand__text">
        <strong>Bilibili 数据分析台</strong>
      </div>
    </RouterLink>

    <div class="topbar__nav">
      <SidebarNavigation orientation="horizontal" />
    </div>

    <div class="topbar__actions">
      <AccountMenu />
    </div>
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
  gap: 20px;
  min-height: 60px;
  padding: 0 24px;
  background: var(--index-panel);
  border-bottom: 1px solid var(--index-border);
  box-shadow: var(--shadow-sm);
}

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
  flex: none;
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

.topbar__nav {
  flex: 1 1 auto;
  min-width: 0;
  overflow-x: auto;
  scrollbar-width: none;
}

.topbar__nav::-webkit-scrollbar {
  display: none;
}

.topbar__actions {
  flex: none;
}

@media (max-width: 1024px) {
  .topbar {
    gap: 12px;
    padding: 0 16px;
  }

  .brand__text span {
    display: none;
  }
}

@media (max-width: 760px) {
  .topbar {
    flex-wrap: wrap;
    row-gap: 6px;
    padding: 10px 16px 8px;
  }

  .topbar__nav {
    order: 3;
    flex-basis: 100%;
    padding-top: 6px;
    border-top: 1px solid var(--index-border);
  }
}
</style>
