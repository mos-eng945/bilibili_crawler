<script setup>
import { useRoute } from 'vue-router'
import { navigationItems } from '@/config/navigation'
import { prefetchRoute } from '@/router'
import { useOverviewStore } from '@/stores'

defineProps({
  iconOnly: {
    type: Boolean,
    default: false,
  },
  orientation: {
    type: String,
    default: 'vertical',
  },
})

const route = useRoute()
const overviewStore = useOverviewStore()

function getItemKey(item) {
  if (typeof item.to === 'string') {
    return item.to
  }
  if (item.overviewType) {
    return `${item.to.path}:${item.overviewType}`
  }
  return item.label
}

function isItemActive(item) {
  if (item.overviewType) {
    if (route.path !== '/overview') {
      return false
    }

    let activeType = overviewStore.selectedCategory
    if (typeof route.query.type === 'string' && route.query.type) {
      activeType = route.query.type
    }

    return activeType === item.overviewType
  }

  return route.path === item.to
}
</script>

<template>
  <nav
    class="nav"
    :class="{
      'is-icon-only': iconOnly,
      'is-horizontal': orientation === 'horizontal',
    }"
    aria-label="功能导航"
  >
    <ul class="nav__list">
      <li v-for="item in navigationItems" :key="getItemKey(item)">
        <RouterLink
          class="nav__item"
          :class="{ 'is-active': isItemActive(item) }"
          :aria-label="item.label"
          :title="item.label"
          :to="item.to"
          @pointerenter="prefetchRoute(item.to)"
          @focus="prefetchRoute(item.to)"
        >
          <component :is="item.icon" :size="18" aria-hidden="true" />
          <span>{{ item.label }}</span>
        </RouterLink>
      </li>
    </ul>
  </nav>
</template>

<style scoped>
.nav {
  flex: 1 1 auto;
  min-height: 0;
  overflow-y: auto;
}

.nav__list {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin: 0;
  padding: 0;
  list-style: none;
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

.nav.is-horizontal {
  flex: none;
  overflow: visible;
}

.nav.is-horizontal .nav__list {
  flex-direction: row;
  align-items: center;
  gap: 2px;
  width: max-content;
  padding: 4px;
  background: rgba(15, 23, 42, 0.04);
  border: 1px solid rgba(15, 23, 42, 0.05);
  border-radius: 999px;
}

.nav.is-horizontal .nav__item {
  width: auto;
  height: 34px;
  gap: 6px;
  padding: 0 14px;
  color: var(--index-muted);
  border-radius: 999px;
  transition: color 0.16s ease, background-color 0.16s ease, box-shadow 0.16s ease;
}

.nav.is-horizontal .nav__item :deep(svg) {
  width: 15px;
  height: 15px;
}

.nav.is-horizontal .nav__item:hover {
  color: var(--index-text);
  background: rgba(255, 255, 255, 0.72);
}

.nav.is-horizontal .nav__item.is-active {
  color: var(--index-accent-strong);
  font-weight: 600;
  background: #ffffff;
  box-shadow: 0 1px 3px rgba(15, 23, 42, 0.08), 0 0 0 1px rgba(251, 114, 153, 0.18);
}

.nav.is-horizontal .nav__item.is-active::before {
  display: none;
}

@media (max-width: 760px) {
  .nav {
    flex: none;
    overflow: visible;
  }

  .nav__list {
    flex-direction: row;
    width: max-content;
  }

  .nav__item,
  .nav.is-icon-only .nav__item {
    justify-content: flex-start;
    flex: none;
    gap: 8px;
    width: auto;
    height: 38px;
    padding: 0 12px;
    white-space: nowrap;
  }

  .nav.is-icon-only .nav__item span {
    display: inline;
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
