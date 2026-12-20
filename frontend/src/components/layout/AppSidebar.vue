<script setup>
import { onBeforeUnmount } from 'vue'
import { storeToRefs } from 'pinia'

import SidebarNavigation from '@/components/layout/SidebarNavigation.vue'
import {
  ICON_MIN_WIDTH,
  KEYBOARD_RESIZE_STEP,
  MAX_SIDEBAR_WIDTH,
  useLayoutStore,
} from '@/stores'

const layoutStore = useLayoutStore()
const { sidebarWidth, sidebarResizing, sidebarIconOnly } = storeToRefs(layoutStore)

let removePointerListeners = null
let resizeFrameId = null
let pendingWidth = null

function cancelPendingResizeFrame() {
  if (resizeFrameId !== null) {
    window.cancelAnimationFrame(resizeFrameId)
    resizeFrameId = null
  }
  pendingWidth = null
}

function stopPointerResize() {
  if (removePointerListeners) {
    removePointerListeners()
    removePointerListeners = null
  }

  if (pendingWidth !== null) {
    layoutStore.setSidebarWidth(pendingWidth)
  }
  cancelPendingResizeFrame()

  if (sidebarResizing.value) {
    layoutStore.setSidebarResizing(false)
    layoutStore.persistSidebarWidth()
  }
}

function startSidebarResize(event) {
  event.preventDefault()
  stopPointerResize()

  const startX = event.clientX
  const startWidth = sidebarWidth.value

  function handlePointerMove(moveEvent) {
    pendingWidth = startWidth + moveEvent.clientX - startX
    if (resizeFrameId !== null) {
      return
    }

    // 拖拽宽度按浏览器刷新帧合批更新，避免高频指针事件触发连续重排。
    resizeFrameId = window.requestAnimationFrame(() => {
      resizeFrameId = null
      if (pendingWidth !== null) {
        layoutStore.setSidebarWidth(pendingWidth)
        pendingWidth = null
      }
    })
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

  layoutStore.setSidebarResizing(true)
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

  layoutStore.nudgeSidebarWidth(delta)
}

onBeforeUnmount(() => {
  stopPointerResize()
})
</script>

<template>
  <aside
    class="sidebar"
    :class="{ 'is-resizing': sidebarResizing }"
    :style="{ '--sidebar-width': sidebarWidth + 'px' }"
  >
    <SidebarNavigation :icon-only="sidebarIconOnly" />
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
    padding: 8px 12px;
    overflow-x: auto;
    scrollbar-width: none;
    -webkit-overflow-scrolling: touch;
    background: var(--index-panel);
    border-right: 0;
    border-bottom: 1px solid var(--index-border);
  }

  .sidebar::-webkit-scrollbar {
    display: none;
  }

  .sidebar-resizer {
    display: none;
  }
}
</style>
