import assert from 'node:assert/strict'
import { after, afterEach, before, test } from 'node:test'
import { createServer } from 'vite'

function createStorage() {
  const values = new Map()
  return {
    getItem(key) {
      if (values.has(key)) {
        return values.get(key)
      }
      return null
    },
    setItem(key, value) {
      values.set(key, String(value))
    },
    removeItem(key) {
      values.delete(key)
    },
  }
}

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

let server
let stores
const originalFetch = globalThis.fetch
const originalLocalStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
const originalSessionStorage = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage')

before(async () => {
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: createStorage(),
  })
  Object.defineProperty(globalThis, 'sessionStorage', {
    configurable: true,
    value: createStorage(),
  })

  server = await createServer({
    server: { middlewareMode: true },
    appType: 'custom',
  })
  stores = await server.ssrLoadModule('/src/stores/index.js')
})

afterEach(() => {
  globalThis.fetch = originalFetch
  const authStore = stores.useAuthStore(stores.pinia)
  const layoutStore = stores.useLayoutStore(stores.pinia)
  const overviewStore = stores.useOverviewStore(stores.pinia)

  authStore.signOut()
  layoutStore.resetSidebarWidth()
  layoutStore.setSidebarResizing(false)
  overviewStore.cancelCategoryRequest()
  overviewStore.resetFilters()
  overviewStore.learningCategories = []
  overviewStore.categoryError = ''
})

after(async () => {
  if (server) {
    await server.close()
  }

  for (const [name, descriptor] of [
    ['localStorage', originalLocalStorage],
    ['sessionStorage', originalSessionStorage],
  ]) {
    if (descriptor) {
      Object.defineProperty(globalThis, name, descriptor)
    } else {
      delete globalThis[name]
    }
  }
})

test('auth store 管理登录会话、资料更新和退出清理', () => {
  const authStore = stores.useAuthStore(stores.pinia)

  assert.equal(authStore.authenticated, false)

  authStore.setSession('session-token', false, { username: 'alice' })
  assert.equal(authStore.authenticated, true)
  assert.equal(authStore.token, 'session-token')
  assert.equal(sessionStorage.getItem('crawler-web-token'), 'session-token')
  assert.equal(localStorage.getItem('crawler-web-token'), null)

  authStore.updateSessionUser({ username: 'alice', avatar: 'https://example.com/a.png' }, 'session-token')
  assert.equal(authStore.currentUser.avatar, 'https://example.com/a.png')

  authStore.setSession('local-token', true, { username: 'bob' })
  assert.equal(localStorage.getItem('crawler-web-token'), 'local-token')
  assert.equal(sessionStorage.getItem('crawler-web-token'), null)

  authStore.updateSessionUser({ username: 'stale' }, 'session-token')
  assert.equal(authStore.currentUser.username, 'bob')

  authStore.signOut()
  assert.equal(authStore.authenticated, false)
  assert.equal(authStore.token, '')
  assert.equal(authStore.currentUser, null)
  assert.equal(localStorage.getItem('crawler-web-token'), null)
  assert.equal(sessionStorage.getItem('crawler-web-token'), null)
})

test('layout store 限制侧栏宽度范围并持久化到本地存储', () => {
  const layoutStore = stores.useLayoutStore(stores.pinia)

  assert.equal(layoutStore.sidebarWidth, stores.DEFAULT_SIDEBAR_WIDTH)
  assert.equal(layoutStore.sidebarIconOnly, false)

  layoutStore.setSidebarWidth(20)
  assert.equal(layoutStore.sidebarWidth, stores.ICON_MIN_WIDTH)
  assert.equal(layoutStore.sidebarIconOnly, true)

  layoutStore.setSidebarWidth(500)
  assert.equal(layoutStore.sidebarWidth, stores.MAX_SIDEBAR_WIDTH)
  assert.equal(layoutStore.sidebarIconOnly, false)

  layoutStore.setSidebarWidth(180)
  layoutStore.nudgeSidebarWidth(-16)
  assert.equal(layoutStore.sidebarWidth, 164)
  assert.equal(layoutStore.sidebarIconOnly, true)
  assert.equal(localStorage.getItem('crawler-web-sidebar-width-compact'), '164')
})

test('overview store 切换类型时同步默认排序，并缓存学习方向列表', async () => {
  const overviewStore = stores.useOverviewStore(stores.pinia)

  overviewStore.selectCategory('search')
  assert.equal(overviewStore.selectedCategory, 'search')
  assert.equal(overviewStore.sortBy, 'relevance')

  overviewStore.selectCategory('all')
  assert.equal(overviewStore.selectedCategory, 'all')
  assert.equal(overviewStore.sortBy, 'score')

  let requestCount = 0
  globalThis.fetch = async () => {
    requestCount += 1
    return jsonResponse({
      categories: [{ id: 'python', name: 'Python' }],
    })
  }

  await overviewStore.loadCategories()
  assert.equal(requestCount, 1)
  assert.deepEqual(overviewStore.learningCategories, [{ id: 'python', name: 'Python' }])

  // 已有缓存时不再重复请求；传 force 时强制刷新。
  await overviewStore.loadCategories()
  assert.equal(requestCount, 1)

  await overviewStore.loadCategories({ force: true })
  assert.equal(requestCount, 2)
})
