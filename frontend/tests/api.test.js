import assert from 'node:assert/strict'
import { after, afterEach, before, test } from 'node:test'
import { createServer } from 'vite'

// 通过 Vite 加载实际模块，沿用项目别名和环境变量；所有 HTTP 请求均使用替身。
function createStorage() {
  const values = new Map()
  return {
    getItem(key) {
      return values.get(key) ?? null
    },
    setItem(key, value) {
      values.set(key, String(value))
    },
    removeItem(key) {
      values.delete(key)
    },
  }
}

let server
let api
let auth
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
  api = await server.ssrLoadModule('/src/api/index.js')
  auth = await server.ssrLoadModule('/src/auth.js')
})

afterEach(() => {
  globalThis.fetch = originalFetch
  auth.signOut()
})

after(async () => {
  await server?.close()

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

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

test('全部接口使用约定的地址、HTTP 方法、请求体和身份凭证', async () => {
  const token = 'test-token'
  const account = { username: 'reader', password: 'abc12345' }
  const profile = { avatar: 'https://example.com/avatar.png' }
  const cookieUpdate = { name: '主号-新', is_active: false }
  const recommendation = { query: 'Python', limit: 5 }
  const cases = [
    ['getHealth', [], 'GET', '/api/health'],
    ['registerAccount', [account], 'POST', '/api/auth/register', '', account],
    ['loginAccount', [account], 'POST', '/api/auth/login', '', account],
    ['logoutAccount', [token], 'POST', '/api/auth/logout', token],
    ['getProfile', [token], 'GET', '/api/user/profile', token],
    ['updateProfile', [token, profile], 'PUT', '/api/user/profile', token, profile],
    ['getBilibiliCookies', [token], 'GET', '/api/bilibili/cookies', token],
    ['getBilibiliCookie', [12, token], 'GET', '/api/bilibili/cookies/12', token],
    ['updateBilibiliCookie', [12, token, cookieUpdate], 'PUT', '/api/bilibili/cookies/12', token, cookieUpdate],
    ['deleteBilibiliCookie', [12, token], 'DELETE', '/api/bilibili/cookies/12', token],
    ['browserLoginBilibiliCookie', [token, {}], 'POST', '/api/bilibili/cookies/browser-login', token, {}],
    ['getTasks', [token], 'GET', '/api/tasks', token],
    ['getTask', [9, token], 'GET', '/api/tasks/9', token],
    ['clearTasks', [token], 'DELETE', '/api/tasks', token],
    ['retryTask', [9, token], 'POST', '/api/tasks/9/retry', token],
    ['getCategories', [], 'GET', '/api/categories'],
    ['getVideos', [], 'GET', '/api/videos'],
    ['getUpVideos', ['123456'], 'GET', '/api/up/123456/videos'],
    ['recommendVideos', [recommendation], 'POST', '/api/recommend', '', recommendation],
    ['getVideo', ['BV-demo'], 'GET', '/api/videos/BV-demo'],
    ['getVideoComments', ['BV-demo'], 'GET', '/api/videos/BV-demo/comments?cursor=0&limit=20'],
    ['getVideoDanmaku', ['BV-demo'], 'GET', '/api/videos/BV-demo/danmaku?cursor=0&limit=50'],
    ['getVideoSubtitles', ['BV-demo'], 'GET', '/api/videos/BV-demo/subtitles'],
    ['getVideoAnalysis', ['BV-demo'], 'GET', '/api/videos/BV-demo/analysis'],
    ['runVideoAnalysis', ['BV-demo'], 'POST', '/api/videos/BV-demo/analysis'],
    ['getVideoFull', ['BV-demo', { query: 'Python' }], 'GET', '/api/videos/BV-demo/full?query=Python'],
    ['stopVideoAnalysis', ['BV-demo'], 'POST', '/api/videos/BV-demo/analysis/stop'],
    ['stopVideoCrawl', ['BV-demo'], 'POST', '/api/videos/BV-demo/crawl/stop'],
    ['crawlVideoAll', ['BV-demo'], 'POST', '/api/videos/BV-demo/crawl'],
    ['crawlVideoInfo', ['BV-demo'], 'POST', '/api/videos/BV-demo/crawl/info'],
    ['crawlVideoComments', ['BV-demo'], 'POST', '/api/videos/BV-demo/crawl/comments'],
    ['crawlVideoDanmaku', ['BV-demo'], 'POST', '/api/videos/BV-demo/crawl/danmaku'],
    ['crawlVideoSubtitles', ['BV-demo'], 'POST', '/api/videos/BV-demo/crawl/subtitles'],
  ]

  // 新增导出函数后必须补充对应的契约检查。
  assert.deepEqual(Object.keys(api).sort(), cases.map(([name]) => name).sort())

  for (const [name, args, method, expectedPath, credential, body] of cases) {
    let requestCount = 0
    globalThis.fetch = async (url, options) => {
      requestCount += 1
      const requestUrl = new URL(url, 'http://localhost')
      assert.equal(requestUrl.pathname + requestUrl.search, expectedPath, name)
      assert.equal(options.method, method, name)

      if (credential) {
        assert.equal(options.headers.Authorization, `Bearer ${credential}`, name)
      } else {
        assert.equal(options.headers.Authorization, undefined, name)
      }

      if (body !== undefined) {
        assert.equal(options.headers['Content-Type'], 'application/json', name)
        assert.deepEqual(JSON.parse(options.body), body, name)
      } else {
        assert.equal(options.body, undefined, name)
      }

      return jsonResponse({ result: name })
    }

    assert.deepEqual(await api[name](...args), { result: name })
    assert.equal(requestCount, 1, name)
  }
})

test('查询参数正确编码，分页游标保留 0，读取请求支持取消', async () => {
  const controller = new AbortController()
  const requests = []
  globalThis.fetch = async (url, options) => {
    requests.push({ url: new URL(url, 'http://localhost'), options })
    return jsonResponse({})
  }

  await api.getVideos({
    category_id: '编程 & 开发', page: 2, page_size: 10, sort_by: 'time',
    ignored: '不能传给后端',
  }, { signal: controller.signal })
  assert.equal(requests[0].url.searchParams.get('category_id'), '编程 & 开发')
  assert.equal(requests[0].url.searchParams.get('page'), '2')
  assert.equal(requests[0].url.searchParams.get('page_size'), '10')
  assert.equal(requests[0].url.searchParams.get('sort_by'), 'time')
  assert.equal(requests[0].url.searchParams.has('ignored'), false)
  assert.equal(requests[0].options.signal, controller.signal)

  await api.getVideos({ category_id: '', page: null, page_size: undefined })
  assert.equal(requests[1].url.search, '')
  await api.getVideoComments('BV/path?x=1', { cursor: 0 })
  assert.equal(requests[2].url.pathname, '/api/videos/BV%2Fpath%3Fx%3D1/comments')
  assert.equal(requests[2].url.searchParams.get('cursor'), '0')
  await api.recommendVideos({ query: 'Python' }, { token: 'optional-token' })
  assert.equal(requests[3].options.headers.Authorization, 'Bearer optional-token')
})

test('缺少凭证或必要路径参数时不发送请求', async () => {
  globalThis.fetch = async () => assert.fail('不应发送请求')
  await assert.rejects(api.getProfile(''), /请先登录/)
  await assert.rejects(api.updateProfile('', { avatar: 'avatar' }), /请先登录/)
  await assert.rejects(api.getTasks(''), /请先登录/)
  await assert.rejects(api.clearTasks(''), /请先登录/)
  await assert.rejects(api.getVideoAnalysis(' '), /请输入视频 BV 号/)
  await assert.rejects(api.getVideoFull(' '), /请输入视频 BV 号/)
  await assert.rejects(api.stopVideoAnalysis(' '), /请输入视频 BV 号/)
  await assert.rejects(api.getUpVideos('123/path'), /有效的 UP 主 MID/)
  await assert.rejects(api.getUpVideos(Number.MAX_SAFE_INTEGER + 1), /大整数请使用字符串/)
})

test('弹幕查询支持按分 P CID 和排序方式传递参数', async () => {
  let requestUrl = ''
  globalThis.fetch = async (url) => {
    requestUrl = new URL(url, 'http://localhost')
    return jsonResponse({ items: [], next_cursor: null, cids: [] })
  }

  await api.getVideoDanmaku('BV-demo', {
    cursor: 20,
    cid: 123456,
    sortBy: 'weight',
  })

  assert.equal(requestUrl.searchParams.get('cursor'), '20')
  assert.equal(requestUrl.searchParams.get('cid'), '123456')
  assert.equal(requestUrl.searchParams.get('sort_by'), 'weight')
})

test('当前凭证返回 401 时退出，旧凭证或登录失败不影响新会话', async () => {
  globalThis.fetch = async () => jsonResponse({ detail: '凭证失效' }, 401)
  auth.setSession('current-token', false)
  await assert.rejects(api.getProfile('current-token'), /凭证失效/)
  assert.equal(auth.token.value, '')

  let finishRequest
  globalThis.fetch = () => new Promise((resolve) => { finishRequest = resolve })
  auth.setSession('old-token', false)
  const oldRequest = api.getTasks('old-token')
  auth.setSession('new-token', true)
  finishRequest(jsonResponse({ detail: '旧凭证失效' }, 401))
  await assert.rejects(oldRequest, /旧凭证失效/)
  assert.equal(auth.token.value, 'new-token')

  globalThis.fetch = async () => jsonResponse({ detail: '密码错误' }, 401)
  await assert.rejects(api.loginAccount({ username: 'reader', password: 'wrong' }), /密码错误/)
  assert.equal(auth.token.value, 'new-token')
})

test('统一处理参数错误、非 JSON 错误、空响应和网络故障', async () => {
  globalThis.fetch = async () => jsonResponse({ detail: [{ msg: '参数错误' }] }, 422)
  await assert.rejects(api.getVideos(), /参数错误/)
  globalThis.fetch = async () => new Response('Bad Gateway', { status: 502 })
  await assert.rejects(api.getCategories(), /请求失败/)
  globalThis.fetch = async () => new Response(null, { status: 204 })
  assert.deepEqual(await api.clearTasks('token'), {})

  auth.setSession('valid-token', false)
  globalThis.fetch = async () => { throw new TypeError('Failed to fetch') }
  await assert.rejects(api.getProfile('valid-token'), /Failed to fetch/)
  assert.equal(auth.token.value, 'valid-token')
})

test('更新资料保持登录存储方式，并忽略旧账号的资料响应', () => {
  auth.setSession('session-token', false, { username: 'reader' })
  auth.updateSessionUser({ username: 'reader', avatar: 'new-avatar' }, 'session-token')
  assert.equal(JSON.parse(sessionStorage.getItem('crawler-web-user')).avatar, 'new-avatar')
  assert.equal(localStorage.getItem('crawler-web-token'), null)

  auth.setSession('local-token', true, { username: 'another-reader' })
  auth.updateSessionUser({ username: 'old-reader' }, 'session-token')
  assert.equal(auth.currentUser.value.username, 'another-reader')
  auth.updateSessionUser({ username: 'another-reader', avatar: 'saved-avatar' }, 'local-token')
  assert.equal(JSON.parse(localStorage.getItem('crawler-web-user')).avatar, 'saved-avatar')
  assert.equal(sessionStorage.getItem('crawler-web-token'), null)
})
