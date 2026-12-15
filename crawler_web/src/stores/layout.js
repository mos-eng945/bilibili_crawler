import { computed, ref } from 'vue'
import { defineStore } from 'pinia'

const SIDEBAR_WIDTH_KEY = 'crawler-web-sidebar-width-compact'

export const ICON_MIN_WIDTH = 64
export const LABEL_HIDE_WIDTH = 176
export const MAX_SIDEBAR_WIDTH = 320
export const DEFAULT_SIDEBAR_WIDTH = 200
export const KEYBOARD_RESIZE_STEP = 16

function clampSidebarWidth(value) {
  if (value < ICON_MIN_WIDTH) {
    return ICON_MIN_WIDTH
  }
  if (value > MAX_SIDEBAR_WIDTH) {
    return MAX_SIDEBAR_WIDTH
  }
  return value
}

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

export const useLayoutStore = defineStore('layout', () => {
  const sidebarWidth = ref(readSidebarWidth())
  const sidebarResizing = ref(false)
  const sidebarIconOnly = computed(() => sidebarWidth.value < LABEL_HIDE_WIDTH)

  function setSidebarWidth(value) {
    sidebarWidth.value = clampSidebarWidth(value)
  }

  function persistSidebarWidth() {
    localStorage.setItem(SIDEBAR_WIDTH_KEY, String(Math.round(sidebarWidth.value)))
  }

  function nudgeSidebarWidth(delta) {
    setSidebarWidth(sidebarWidth.value + delta)
    persistSidebarWidth()
  }

  function setSidebarResizing(value) {
    sidebarResizing.value = Boolean(value)
  }

  function resetSidebarWidth() {
    sidebarWidth.value = DEFAULT_SIDEBAR_WIDTH
    persistSidebarWidth()
  }

  return {
    sidebarWidth,
    sidebarResizing,
    sidebarIconOnly,
    setSidebarWidth,
    persistSidebarWidth,
    nudgeSidebarWidth,
    setSidebarResizing,
    resetSidebarWidth,
  }
})
