/**
 * Fastify 后端单元测试与接口集成测试。
 */

import assert from 'node:assert/strict'
import { after, before, describe, it } from 'node:test'
import { buildApp } from '../src/app.js'
import { closePrisma, connectDatabase, getPrisma } from '../src/db.js'
import {
  calculateLockSeconds,
  createAccessToken,
  decodeAccessToken,
  hashPassword,
  verifyPassword,
} from '../src/security.js'
import {
  analyzeVideoContentInPython,
  classifyQueryInPython,
  closePythonDaemon,
} from '../src/services/pythonBridge.js'
import { calculateSearchComprehensiveScore } from '../src/services/recommendService.js'
import { parseCsvText } from '../src/services/videoPersistService.js'
import { calculatePopularity, roundNumber } from '../src/services/videoService.js'

describe('security 与评分核心逻辑', () => {
  it('Argon2 密码哈希与校验正常', async () => {
    const hash = await hashPassword('Abc12345')
    assert.ok(hash.startsWith('$argon2id$'))
    assert.equal(await verifyPassword('Abc12345', hash), true)
    assert.equal(await verifyPassword('Wrong999', hash), false)
  })

  it('JWT 签发与解析一致', () => {
    const token = createAccessToken('alice_01')
    const payload = decodeAccessToken(token)
    assert.equal(payload.sub, 'alice_01')
  })

  it('登录失败锁定秒数符合指数退避规则', () => {
    assert.equal(calculateLockSeconds(1), 0)
    assert.equal(calculateLockSeconds(4), 0)
    assert.equal(calculateLockSeconds(5), 30)
    assert.equal(calculateLockSeconds(7), 60)
    assert.equal(calculateLockSeconds(9), 120)
    assert.equal(calculateLockSeconds(99), 1800)
  })

  it('基础热度分计算在 0 到 1 之间且结果合理', () => {
    const low = calculatePopularity(0, 0, 0, 0)
    const high = calculatePopularity(1000000, 50000, 60000, 10000)
    assert.equal(low, 0)
    assert.equal(roundNumber(high, 4), 1)
  })

  it('推荐搜索综合评分使用五项搜索指标且评论量参与计算', () => {
    const emptyScore = calculateSearchComprehensiveScore({
      view_count: 0,
      like_count: 0,
      comment_count: 0,
      favorite_count: 0,
      danmaku_count: 0,
    })
    assert.equal(emptyScore, 0)

    const maxScore = calculateSearchComprehensiveScore({
      view_count: 1000000,
      like_count: 25000,
      comment_count: 1000,
      favorite_count: 50000,
      danmaku_count: 10000,
    })
    assert.equal(roundNumber(maxScore, 4), 1)

    const baseItem = {
      view_count: 10000,
      like_count: 200,
      favorite_count: 300,
      danmaku_count: 1000,
    }
    const withoutComments = calculateSearchComprehensiveScore({
      ...baseItem,
      comment_count: 0,
    })
    const withComments = calculateSearchComprehensiveScore({
      ...baseItem,
      comment_count: 1000,
    })
    assert.equal(roundNumber(withComments - withoutComments, 4), 0.1)
  })
  it('parseCsvText 支持 BOM、引号内逗号、转义引号与多行内容', () => {
    const raw = '\uFEFFrpid,user_name,message\r\n101,"张三","第一行\n第二行, ""很清楚"""\r\n102,李四,简短评论\r\n'
    const rows = parseCsvText(raw)
    assert.equal(rows.length, 2)
    assert.equal(rows[0].rpid, '101')
    assert.equal(rows[0].user_name, '张三')
    assert.equal(rows[0].message, '第一行\n第二行, "很清楚"')
    assert.equal(rows[1].rpid, '102')
    assert.equal(rows[1].message, '简短评论')
  })
})

describe('Python 桥接子进程', () => {
  it('classify_query 可正常调用 jieba 与 TF-IDF 识别分类', async () => {
    const result = await classifyQueryInPython('Python 爬虫教程')
    assert.equal(result.ok, true)
    assert.deepEqual(result.category, {
      id: 'programming',
      name: '编程开发',
    })
    assert.ok(Array.isArray(result.candidates))
    assert.ok(result.candidates.length > 0)
  })

  it('analyze_video_content 可纯计算弹幕情感与字幕关键词（无数据库依赖）', async () => {
    const result = await analyzeVideoContentInPython(
      'BV1xx411c7mD',
      ['讲得非常清楚，学到了很多', '通俗易懂，感谢老师'],
      [
        { language: 'ai-zh', content: '本节课讲解 Python 爬虫基础与数据结构算法' },
        { language: 'ai-zh', content: '使用正则表达式和网络请求抓取网页内容' },
      ],
    )
    assert.equal(result.ok, true)
    assert.equal(result.danmaku_count, 2)
    assert.equal(result.subtitle_count, 2)
    assert.equal(typeof result.sentiment, 'number')
    assert.ok(result.sentiment >= 0 && result.sentiment <= 1)
    assert.equal(typeof result.keywords, 'string')
  })
})

describe('Fastify HTTP 路由与参数校验', () => {
  let app

  before(async () => {
    app = await buildApp({ logger: false })
  })

  after(async () => {
    closePythonDaemon()
    await app.close()
    await closePrisma()
  })

  it('GET /api/health 返回 ok', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/health' })
    assert.equal(res.statusCode, 200)
    assert.deepEqual(res.json(), { status: 'ok' })
  })

  it('GET /api/categories 返回分类列表', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/categories' })
    assert.equal(res.statusCode, 200)
    const body = res.json()
    assert.ok(Array.isArray(body.categories))
    assert.ok(body.categories.length > 0)
    assert.ok(body.categories[0].id)
    assert.ok(body.categories[0].name)
  })

  it('POST /api/auth/register 校验非法参数返回 422 与 detail', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/register',
      payload: {
        username: '1bad',
        password: 'abc',
        confirm_password: 'def',
      },
    })
    assert.equal(res.statusCode, 422)
    assert.equal(typeof res.json().detail, 'string')
  })

  it('GET /api/user/profile 未携带凭证返回 401', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/user/profile' })
    assert.equal(res.statusCode, 401)
    assert.deepEqual(res.json(), { detail: '未登录' })
  })

  it('GET /api/user/profile 携带无效 Token 返回 401', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/user/profile',
      headers: { authorization: 'Bearer invalid.token.value' },
    })
    assert.equal(res.statusCode, 401)
    assert.deepEqual(res.json(), { detail: '登录已过期' })
  })

  it('POST /api/auth/logout 返回退出成功提示', async () => {
    const res = await app.inject({ method: 'POST', url: '/api/auth/logout' })
    assert.equal(res.statusCode, 200)
    assert.deepEqual(res.json(), { message: '已退出登录' })
  })

  it('POST /api/videos/:bvid/analysis/stop 校验 BV 号并返回状态', async () => {
    const invalidRes = await app.inject({
      method: 'POST',
      url: '/api/videos/not-a-bvid/analysis/stop',
    })
    assert.equal(invalidRes.statusCode, 400)
    assert.deepEqual(invalidRes.json(), { detail: 'BV 号格式错误' })

    const validRes = await app.inject({
      method: 'POST',
      url: '/api/videos/BV1xx411c7mD/analysis/stop',
    })
    assert.equal(validRes.statusCode, 200)
    assert.deepEqual(validRes.json(), {
      message: '当前没有正在运行的分析任务',
      bvid: 'BV1xx411c7mD',
      stopped: false,
    })
  })

  it('POST /api/recommend 校验 duration_min > duration_max 返回 400', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/recommend',
      payload: {
        query: 'Python',
        filters: {
          duration_min: 300,
          duration_max: 100,
        },
      },
    })
    assert.equal(res.statusCode, 400)
    assert.deepEqual(res.json(), { detail: 'duration_min 不能大于 duration_max' })
  })

  it('POST /api/recommend 不再接受旧的 popularity 排序', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/recommend',
      payload: {
        query: 'Python',
        filters: {
          sort_by: 'popularity',
        },
      },
    })
    assert.equal(res.statusCode, 422)
    assert.deepEqual(res.json(), {
      detail: 'sort_by 只支持 score、relevance、view 或 time',
    })
  })

  it('GET /api/up/:mid/videos 校验非法 MID 返回 422', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/up/abc/videos' })
    assert.equal(res.statusCode, 422)
    assert.equal(typeof res.json().detail, 'string')
  })

  it('MySQL 端到端认证与用户资料闭环测试（数据库可用时执行）', async (t) => {
    let dbAvailable = true
    try {
      await connectDatabase()
    } catch {
      dbAvailable = false
    }

    if (!dbAvailable) {
      t.skip('本地 MySQL 当前不可连接，跳过数据库端到端测试')
      return
    }

    const suffix = String(Date.now()).slice(-6)
    const testUser = `ftuser_${suffix}`
    const prisma = getPrisma()

    try {
      // 1. 注册
      const regRes = await app.inject({
        method: 'POST',
        url: '/api/auth/register',
        payload: {
          username: testUser,
          password: 'Password123',
          confirm_password: 'Password123',
        },
      })
      assert.equal(regRes.statusCode, 201)
      const regBody = regRes.json()
      assert.equal(regBody.user.username, testUser)
      assert.ok(regBody.token)

      // 2. 重复注册返回 409
      const dupRes = await app.inject({
        method: 'POST',
        url: '/api/auth/register',
        payload: {
          username: testUser,
          password: 'Password123',
          confirm_password: 'Password123',
        },
      })
      assert.equal(dupRes.statusCode, 409)

      // 3. 登录
      const loginRes = await app.inject({
        method: 'POST',
        url: '/api/auth/login',
        payload: {
          username: testUser,
          password: 'Password123',
        },
      })
      assert.equal(loginRes.statusCode, 200)
      const token = loginRes.json().token

      // 4. 获取与更新资料
      const profileRes = await app.inject({
        method: 'GET',
        url: '/api/user/profile',
        headers: { authorization: `Bearer ${token}` },
      })
      assert.equal(profileRes.statusCode, 200)
      assert.equal(profileRes.json().username, testUser)

      const newAvatar = 'https://example.com/new-avatar.png'
      const updateRes = await app.inject({
        method: 'PUT',
        url: '/api/user/profile',
        headers: { authorization: `Bearer ${token}` },
        payload: { avatar: newAvatar },
      })
      assert.equal(updateRes.statusCode, 200)
      assert.equal(updateRes.json().avatar, newAvatar)

      // 5. 获取并清空搜索历史
      const historyRes = await app.inject({
        method: 'GET',
        url: '/api/user/search_history',
        headers: { authorization: `Bearer ${token}` },
      })
      assert.equal(historyRes.statusCode, 200)
      assert.deepEqual(historyRes.json().history, [])

      const clearRes = await app.inject({
        method: 'DELETE',
        url: '/api/user/search_history',
        headers: { authorization: `Bearer ${token}` },
      })
      assert.equal(clearRes.statusCode, 200)
      assert.deepEqual(clearRes.json(), { message: '已清空搜索历史' })

      // 6. 视频列表接口可正常响应
      const videosRes = await app.inject({
        method: 'GET',
        url: '/api/videos?page=1&page_size=5',
      })
      assert.equal(videosRes.statusCode, 200)
      assert.ok(Array.isArray(videosRes.json().videos))
    } finally {
      const existingUser = await prisma.user.findUnique({
        where: { username: testUser },
        select: { id: true },
      })
      if (existingUser) {
        await prisma.searchHistory.deleteMany({
          where: { user_id: existingUser.id },
        })
      }
      await prisma.loginAttempt.deleteMany({
        where: { username: testUser },
      })
      await prisma.user.deleteMany({
        where: { username: testUser },
      })
    }
  })
})
