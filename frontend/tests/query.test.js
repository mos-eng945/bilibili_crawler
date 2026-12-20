import assert from 'node:assert/strict'
import { after, afterEach, before, test } from 'node:test'
import { createRenderer } from 'vue'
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
let useVideoQuery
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
  const module = await server.ssrLoadModule('/src/composables/useVideoQuery.js')
  useVideoQuery = module.useVideoQuery
})

afterEach(() => {
  globalThis.fetch = originalFetch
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

// 使用无 DOM 的 Vue 宿主验证组件生命周期，不需要安装额外测试依赖。
function mountVideoQuery() {
  const renderer = createRenderer({
    createComment: () => ({}),
    insert() {},
    remove() {},
    parentNode: () => null,
    nextSibling: () => null,
  })
  let query
  const app = renderer.createApp({
    setup() {
      query = useVideoQuery()
      return () => null
    },
  })
  app.mount({})
  return { query, unmount: () => app.unmount() }
}

test('加载期间阻止重复查询，成功后保存视频信息', async () => {
  let finishRequest
  let requestCount = 0
  globalThis.fetch = () => {
    requestCount += 1
    return new Promise((resolve) => {
      finishRequest = resolve
    })
  }

  const { query, unmount } = mountVideoQuery()

  try {
    const first = query.queryVideo('BV1demo', 'info')
    assert.equal(query.loading.value, true)
    await query.queryVideo('BV2other', 'info')
    assert.equal(requestCount, 1)

    finishRequest(jsonResponse({ bvid: 'BV1demo', title: '测试视频' }))
    await first
    assert.deepEqual(query.video.value, { bvid: 'BV1demo', title: '测试视频' })
    assert.equal(query.queried.value, true)
    assert.equal(query.loading.value, false)
  } finally {
    unmount()
  }
})

test('评论游标分页追加数据，追加失败保留已有记录，游标重复时停止翻页', async () => {
  const urls = []
  let shouldFail = false
  let responseQueue = [
    { items: [{ rpid: 1 }], next_cursor: 20 },
    { items: [{ rpid: 2 }], next_cursor: 20 },
  ]

  globalThis.fetch = async (url) => {
    urls.push(url)
    if (shouldFail) {
      return jsonResponse({ detail: '连接失败' }, 500)
    }
    return jsonResponse(responseQueue.shift())
  }

  const { query, unmount } = mountVideoQuery()

  try {
    await query.queryVideo('BV1demo', 'comments')
    assert.equal(query.records.value.length, 1)
    assert.equal(query.hasMore.value, true)

    shouldFail = true
    await query.loadMore()
    assert.equal(query.records.value.length, 1)
    assert.equal(query.error.value, '连接失败')
    assert.equal(query.hasMore.value, true)

    shouldFail = false
    await query.loadMore()
    assert.equal(query.records.value.length, 2)
    assert.equal(query.error.value, '')
    assert.equal(query.hasMore.value, false)
    assert.equal(urls[0], '/api/videos/BV1demo/comments?cursor=0&limit=20')
    assert.equal(urls[2], '/api/videos/BV1demo/comments?cursor=20&limit=20')
  } finally {
    unmount()
  }
})

test('重置或组件卸载时取消旧请求，迟到的响应不会污染状态', async () => {
  let rejectRequest
  let requestSignal
  globalThis.fetch = (url, options) => {
    requestSignal = options.signal
    return new Promise((resolve, reject) => {
      rejectRequest = reject
    })
  }

  const { query, unmount } = mountVideoQuery()
  const pending = query.queryVideo('BV1demo', 'info')
  unmount()

  assert.equal(requestSignal.aborted, true)
  rejectRequest(new Error('请求取消'))
  await pending

  assert.equal(query.video.value, null)
  assert.equal(query.error.value, '')
  assert.equal(query.loading.value, false)
})
