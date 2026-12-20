<script setup>
import AccountMenu from '@/components/AccountMenu.vue'
</script>

<template>
  <header class="topbar">
    <div class="topbar__inner">
      <RouterLink class="brand" to="/project">
        <img class="brand__mark" src="@/assets/brand.png" alt="" width="30" height="30" />
        <div class="brand__text">
          <strong>Bilibili 数据分析台</strong>
        </div>
      </RouterLink>

      <div class="topbar__actions">
        <AccountMenu />
      </div>
    </div>
  </header>
</template>

<style scoped>
.topbar {
  position: sticky;
  top: 0;
  z-index: 20;
  background: rgba(255, 255, 255, 0.9);
  backdrop-filter: blur(12px);
  -webkit-backdrop-filter: blur(12px);
  border-bottom: 1px solid var(--index-border);
}

.topbar::before {
  position: absolute;
  top: 0;
  right: 0;
  left: 0;
  height: 2px;
  background: var(--brand-stripe);
  opacity: 0.85;
  content: '';
}

.topbar__inner {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  width: 100%;
  min-height: 64px;
  padding: 0 24px;
}

.brand {
  display: inline-flex;
  flex: none;
  align-items: center;
  gap: 10px;
  min-width: 0;
  color: inherit;
  text-decoration: none;
  transition: opacity 0.15s ease;
}

.brand:hover {
  opacity: 0.84;
}

.brand__mark {
  display: block;
  flex: none;
  object-fit: contain;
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
  letter-spacing: -0.02em;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.topbar__actions {
  display: flex;
  flex: none;
  align-items: center;
}

@media (max-width: 760px) {
  .topbar__inner {
    min-height: 58px;
    padding: 0 16px;
  }
}
</style>
