<script setup>
import { computed, onBeforeUnmount, ref } from 'vue'

import SidebarActions from '@/components/layout/SidebarActions.vue'
import SidebarNavigation from '@/components/layout/SidebarNavigation.vue'

const SIDEBAR_WIDTH_KEY = 'crawler-web-sidebar-width-compact'
const ICON_MIN_WIDTH = 64
const LABEL_HIDE_WIDTH = 176
const MAX_SIDEBAR_WIDTH = 320
const DEFAULT_SIDEBAR_WIDTH = 200
const KEYBOARD_RESIZE_STEP = 16

const emit = defineEmits(['resize-state-change'])

function readSidebarWidth() {
  const storedValue = localStorage.getItem(SIDEBAR_WIDTH_KEY)
  if (storedValue === null) {
    return DEFAULT_SIDEBAR_WIDTH
  }

  const storedWidth = Number(storedValue)
  if (!Number.isFinite(storedWidth)) {
    return DEFAULT_SIDEBAR_WIDTH
  }
  return clampSidebarWidth(storedWidth)
}

function clampSidebarWidth(value) {
  if (value < ICON_MIN_WIDTH) {
    return ICON_MIN_WIDTH
  }
  if (value > MAX_SIDEBAR_WIDTH) {
    return MAX_SIDEBAR_WIDTH
  }
  return value
}

function persistSidebarWidth() {
  localStorage.setItem(SIDEBAR_WIDTH_KEY, String(Math.round(sidebarWidth.value)))
}

const sidebarWidth = ref(readSidebarWidth())
const resizing = ref(false)
const sidebarIconOnly = computed(() => sidebarWidth.value < LABEL_HIDE_WIDTH)

let removePointerListeners = null

function setResizing(value) {
  resizing.value = value
  emit('resize-state-change', value)
}

function stopPointerResize() {
  if (removePointerListeners) {
    removePointerListeners()
    removePointerListeners = null
  }

  if (resizing.value) {
    setResizing(false)
    persistSidebarWidth()
  }
}

function startSidebarResize(event) {
  event.preventDefault()
  stopPointerResize()

  const startX = event.clientX
  const startWidth = sidebarWidth.value

  function handlePointerMove(moveEvent) {
    const nextWidth = startWidth + moveEvent.clientX - startX
    sidebarWidth.value = clampSidebarWidth(nextWidth)
  }

  function handlePointerEnd() {
    stopPointerResize()
  }

  window.addEventListener('pointermove', handlePointerMove)
  window.addEventListener('pointerup', handlePointerEnd)
  window.addEventListener('pointercancel', handlePointerEnd)

  removePointerListeners = () => {
    window.removeEventListener('pointermove', handlePointerMove)
    window.removeEventListener('pointerup', handlePointerEnd)
    window.removeEventListener('pointercancel', handlePointerEnd)
  }

  setResizing(true)
}

function handleSidebarResizeKeydown(event) {
  if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') {
    return
  }
  event.preventDefault()

  let delta = KEYBOARD_RESIZE_STEP
  if (event.key === 'ArrowLeft') {
    delta = -KEYBOARD_RESIZE_STEP
  }

  sidebarWidth.value = clampSidebarWidth(sidebarWidth.value + delta)
  persistSidebarWidth()
}

onBeforeUnmount(() => {
  stopPointerResize()
})
</script>

<template>
  <aside
    class="sidebar"
    :class="{ 'is-resizing': resizing }"
    :style="{ '--sidebar-width': sidebarWidth + 'px' }"
  >
    <SidebarNavigation :icon-only="sidebarIconOnly" />
    <SidebarActions :icon-only="sidebarIconOnly" />

    <div
      class="sidebar-resizer"
      role="separator"
      aria-label="调整侧栏宽度"
      aria-orientation="vertical"
      :aria-valuemin="ICON_MIN_WIDTH"
      :aria-valuemax="MAX_SIDEBAR_WIDTH"
      :aria-valuenow="sidebarWidth"
      tabindex="0"
      @pointerdown="startSidebarResize"
      @keydown="handleSidebarResizeKeydown"
    ></div>
  </aside>
</template>

<style scoped>
.sidebar {
  position: sticky;
  top: 64px;
  z-index: 10;
  display: flex;
  flex-direction: column;
  align-self: start;
  width: var(--sidebar-width);
  height: calc(100vh - 64px);
  min-width: 0;
  padding: 22px 12px;
  overflow: visible;
  background: var(--index-panel);
  border-right: 1px solid var(--index-border);
  transition: width 0.2s ease, opacity 0.16s ease, padding 0.2s ease,
    border-color 0.2s ease;
}

.sidebar.is-resizing {
  transition: none;
}

.sidebar-resizer {
  position: absolute;
  top: 0;
  right: -4px;
  z-index: 8;
  width: 8px;
  height: 100%;
  cursor: col-resize;
  touch-action: none;
}

.sidebar-resizer::before {
  position: absolute;
  top: 20px;
  left: 2px;
  width: 4px;
  height: 58px;
  background: var(--index-border-strong);
  border-radius: 999px;
  content: '';
  transition: background-color 0.15s ease;
}

.sidebar-resizer:hover::before,
.sidebar-resizer:focus-visible::before {
  background: var(--index-accent);
}

.sidebar-resizer:focus-visible {
  outline: none;
}

@media (max-width: 760px) {
  .sidebar {
    position: sticky;
    top: 58px;
    z-index: 15;
    display: flex;
    flex-direction: row;
    align-items: center;
    width: 100%;
    height: auto;
    padding: 8px;
    overflow-x: auto;
    background: var(--index-panel);
    border-right: 0;
    border-bottom: 1px solid var(--index-border);
  }

  .sidebar-resizer {
    display: none;
  }
}
</style>
