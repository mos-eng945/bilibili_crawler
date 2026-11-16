<script setup>
import { navigationItems } from '@/config/navigation'

defineProps({
  iconOnly: {
    type: Boolean,
    default: false,
  },
})
</script>

<template>
  <nav class="nav" :class="{ 'is-icon-only': iconOnly }" aria-label="功能导航">
    <RouterLink
      v-for="item in navigationItems"
      :key="item.to"
      class="nav__item"
      active-class="is-active"
      :aria-label="item.label"
      :title="item.label"
      :to="item.to"
    >
      <component :is="item.icon" :size="18" aria-hidden="true" />
      <span>{{ item.label }}</span>
    </RouterLink>
  </nav>
</template>

<style scoped>
.nav {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.nav__item {
  position: relative;
  display: flex;
  align-items: center;
  gap: 11px;
  width: 100%;
  height: 42px;
  padding: 0 12px;
  color: var(--index-muted);
  text-decoration: none;
  border-radius: 6px;
  transition: color 0.15s ease, background-color 0.15s ease;
}

.nav__item:hover {
  color: var(--index-text);
  background: var(--index-surface-hover);
}

.nav__item.is-active {
  color: var(--index-text);
  background: var(--index-accent-soft);
}

.nav__item.is-active::before {
  position: absolute;
  top: 13px;
  left: 0;
  width: 2px;
  height: 16px;
  background: var(--index-accent);
  border-radius: 2px;
  content: '';
}

.nav__item span {
  overflow: hidden;
  font-size: 13px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.nav.is-icon-only .nav__item {
  justify-content: center;
  gap: 0;
  padding: 0;
}

.nav.is-icon-only .nav__item span {
  display: none;
}

.nav.is-icon-only .nav__item.is-active::before {
  top: auto;
  right: auto;
  bottom: 5px;
  left: 50%;
  width: 16px;
  height: 2px;
  transform: translateX(-50%);
}

@media (max-width: 760px) {
  .nav {
    flex: none;
    flex-direction: row;
    width: max-content;
  }

  .nav__item {
    width: auto;
    padding: 0 12px;
  }

  .nav__item.is-active::before,
  .nav.is-icon-only .nav__item.is-active::before {
    top: auto;
    right: 12px;
    bottom: 0;
    left: 12px;
    width: auto;
    height: 2px;
    transform: none;
  }
}
</style>
