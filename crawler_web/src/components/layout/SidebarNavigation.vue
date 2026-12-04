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
  gap: 6px;
}

.nav__item {
  position: relative;
  display: flex;
  align-items: center;
  gap: 11px;
  width: 100%;
  height: 42px;
  padding: 0 13px;
  color: var(--index-muted);
  font-weight: 500;
  text-decoration: none;
  border-radius: 10px;
  transition: color 0.16s ease, background-color 0.16s ease, transform 0.16s ease;
}

.nav__item:hover {
  color: var(--index-text);
  background: var(--index-surface-hover);
}

.nav__item.is-active {
  color: var(--index-accent-strong);
  font-weight: 600;
  background: linear-gradient(90deg, var(--index-accent-soft) 0%, rgba(255, 241, 245, 0.55) 100%);
  box-shadow: inset 0 0 0 1px var(--accent-border);
}

.nav__item.is-active::before {
  position: absolute;
  top: 11px;
  left: 0;
  width: 3px;
  height: 20px;
  background: var(--accent-gradient);
  border-radius: 0 3px 3px 0;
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
