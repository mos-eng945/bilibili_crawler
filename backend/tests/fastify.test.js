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
  decryptCookieValue,
  encryptCookieValue,
  hashPassword,
  verifyPassword,
} from '../src/security.js'
import {
  formatCookieHeader,
  mergeCookiesFromCrossDomainUrl,
  parseSetCookieHeaders,
} from '../src/services/bilibiliQrService.js'
import {
  signWbiParams,
} from '../src/crawler/bilibiliApi.js'
import {
  cleanHtmlText,
  formatMilliseconds,
  normalizeUrl,
  parseDurationSeconds,
  zoneName,
} from '../src/crawler/common.js'
import {
  decodeDmSegMobileReply,
} from '../src/crawler/dmProto.js'
import {
  analyzeVideoContent,
  classifyQuery,
  computeRelevance,
} from '../src/services/nlpService.js'
import { calculateSearchComprehensiveScore } from '../src/services/recommendService.js'
import { parseCsvText } from '../src/services/videoPersistService.js'
import { calculatePopularity, parseKeywordTokens, roundNumber } from '../src/services/videoService.js'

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

  it('Cookie AES-256-GCM 加密与解密正常且防篡改', () => {
    const plain = 'SESSDATA=secret_demo_123; bili_jct=abc456;'
    const enc1 = encryptCookieValue(plain)
    const enc2 = encryptCookieValue(plain)
    assert.ok(enc1.startsWith('enc:v1:'))
    assert.notEqual(enc1, enc2)
    assert.equal(enc1.includes('secret_demo_123'), false)
    assert.equal(decryptCookieValue(enc1), plain)
    assert.equal(decryptCookieValue(enc2), plain)
    assert.throws(() => decryptCookieValue(`${enc1.slice(0, -2)}AA`))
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

  it('Bilibili 二维码登录 Cookie 提取与拼接逻辑正常', () => {
    const cookieMap = parseSetCookieHeaders([
      'SESSDATA=sess_abc; Path=/; Domain=.bilibili.com; HttpOnly',
      'bili_jct=csrf_123; Path=/; Domain=.bilibili.com',
      'deleted_key=deleted; Path=/',
    ])
    mergeCookiesFromCrossDomainUrl(
      cookieMap,
      'https://passport.biligame.com/x/passport-login/web/crossDomain?DedeUserID=998877&SESSDATA=other_sess&Expires=15552000',
    )
    assert.equal(cookieMap.get('SESSDATA'), 'sess_abc')
    assert.equal(cookieMap.get('bili_jct'), 'csrf_123')
    assert.equal(cookieMap.get('DedeUserID'), '998877')
    assert.equal(cookieMap.has('deleted_key'), false)
    assert.equal(cookieMap.has('Expires'), false)

    const header = formatCookieHeader(cookieMap)
    assert.ok(header.includes('SESSDATA=sess_abc'))
    assert.ok(header.includes('bili_jct=csrf_123'))
    assert.ok(header.includes('DedeUserID=998877'))
  })

  it('parseKeywordTokens 正确拆分去重并限制词数', () => {
    assert.deepEqual(parseKeywordTokens(''), [])
    assert.deepEqual(parseKeywordTokens('   '), [])
    assert.deepEqual(parseKeywordTokens('  doge   广东  doge  '), ['doge', '广东'])
    assert.equal(parseKeywordTokens('a b c d e f g h i j').length, 8)
  })
})

describe('纯 JS 爬虫与 NLP 分析核心逻辑', () => {
  it('WBI 签名生成包含 wts 与 32 位 md5 w_rid', () => {
    const query = signWbiParams({ bvid: 'BV1xx411c7mD', cid: 12345 }, 'ea1db124af3c7062474693fa704f4ff8')
    assert.ok(query.includes('bvid=BV1xx411c7mD'))
    assert.ok(query.includes('cid=12345'))
    assert.ok(/wts=\d+/.test(query))
    assert.ok(/w_rid=[0-9a-f]{32}$/.test(query))
  })

  it('爬虫通用工具可正确解析时长、URL、HTML 标签与分区名', () => {
    assert.equal(cleanHtmlText('<em class="keyword">Python</em> &amp; JS'), 'Python & JS')
    assert.equal(normalizeUrl('//i0.hdslb.com/a.jpg'), 'https://i0.hdslb.com/a.jpg')
    assert.equal(normalizeUrl('http://i0.hdslb.com/a.jpg'), 'https://i0.hdslb.com/a.jpg')
    assert.equal(parseDurationSeconds('1:02:03'), 3723)
    assert.equal(parseDurationSeconds('1:30'), 90)
    assert.equal(formatMilliseconds(3723000), '01:02:03')
    assert.equal(zoneName(231), '计算机技术')
  })

  it('纯 JS Protobuf 解码器可解析 DmSegMobileReply 弹幕分段', () => {
    // 手工构造一条 DanmakuElem: id=42, progress=1500, content="讲得清楚", weight=8
    const contentBytes = Buffer.from('讲得清楚', 'utf-8')
    const elemBytes = Buffer.concat([
      Buffer.from([0x08, 42]), // field 1 (id): 42
      Buffer.from([0x10, 0xdc, 0x0b]), // field 2 (progress): 1500
      Buffer.from([0x3a, contentBytes.length]), // field 7 (content)
      contentBytes,
      Buffer.from([0x48, 8]), // field 9 (weight): 8
    ])
    const replyBytes = Buffer.concat([
      Buffer.from([0x0a, elemBytes.length]), // field 1 (elems)
      elemBytes,
    ])
    const elems = decodeDmSegMobileReply(replyBytes)
    assert.equal(elems.length, 1)
    assert.equal(elems[0].id, 42n)
    assert.equal(elems[0].progress, 1500)
    assert.equal(elems[0].content, '讲得清楚')
    assert.equal(elems[0].weight, 8)
  })

  it('classifyQuery 可纯 JS 识别学习方向分类', async () => {
    const result = await classifyQuery('Python 爬虫教程')
    assert.equal(result.ok, true)
    assert.deepEqual(result.category, {
      id: 'programming',
      name: '编程开发',
    })
    assert.ok(Array.isArray(result.candidates))
    assert.ok(result.candidates.length > 0)
  })

  it('analyzeVideoContent 可纯 JS 计算弹幕情感与字幕关键词', async () => {
    const result = await analyzeVideoContent(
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

  it('computeRelevance 可纯 JS 计算视频文本与查询词的匹配度', async () => {
    const result = await computeRelevance({
      query: 'Python 爬虫基础教程',
      video_text: 'Python 爬虫基础教程：请求接口、解析数据与数据结构',
    })
    assert.equal(result.ok, true)
    assert.equal(typeof result.relevance_score, 'number')
    assert.ok(result.relevance_score > 0 && result.relevance_score <= 1)
  })
})

describe('Fastify HTTP 路由与参数校验', () => {
  let app

  before(async () => {
    app = await buildApp({ logger: false })
  })

  after(async () => {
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

  it('POST /api/videos/:bvid/analysis/stop 未携带凭证返回 401', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/videos/BV1xx411c7mD/analysis/stop',
    })
    assert.equal(res.statusCode, 401)
    assert.deepEqual(res.json(), { detail: '未登录' })
  })

  it('POST /api/bilibili/cookies/qr/generate 未携带凭证返回 401', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/bilibili/cookies/qr/generate',
      payload: {},
    })
    assert.equal(res.statusCode, 401)
    assert.deepEqual(res.json(), { detail: '未登录' })
  })

  it('POST /api/bilibili/cookies/qr/poll 未携带凭证返回 401', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/bilibili/cookies/qr/poll',
      payload: { qrcode_key: 'demo_key' },
    })
    assert.equal(res.statusCode, 401)
    assert.deepEqual(res.json(), { detail: '未登录' })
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

      // 5. 视频列表接口可正常响应
      const videosRes = await app.inject({
        method: 'GET',
        url: '/api/videos?page=1&page_size=5',
      })
      assert.equal(videosRes.statusCode, 200)
      assert.ok(Array.isArray(videosRes.json().videos))

      // 7. 接口文档 Swagger OpenAPI JSON 可正常访问
      const docsJsonRes = await app.inject({
        method: 'GET',
        url: '/docs/json',
      })
      assert.equal(docsJsonRes.statusCode, 200)
      const openApiSpec = docsJsonRes.json()
      assert.ok(openApiSpec.paths && openApiSpec.paths['/api/bilibili/cookies/qr/generate'])

      // 8. Bilibili Cookie 管理流程（仅加密落库、接口绝不暴露 Cookie 内容）
      const testUserRow = await prisma.user.findUnique({
        where: { username: testUser },
        select: { id: true },
      })
      const encryptedSeed = encryptCookieValue(
        'SESSDATA=test_sessdata_123456; bili_jct=test_jct_7890;',
      )
      await prisma.bilibiliCookie.create({
        data: {
          user_id: testUserRow.id,
          name: '主号',
          cookie_value: encryptedSeed,
          remark: '测试用途',
          is_active: true,
        },
      })

      // 列表查询：只返回元数据，不暴露 cookie_value / cookie_preview
      const listCookieRes = await app.inject({
        method: 'GET',
        url: '/api/bilibili/cookies?is_active=true',
        headers: { authorization: `Bearer ${token}` },
      })
      assert.equal(listCookieRes.statusCode, 200)
      assert.equal(listCookieRes.json().total, 1)
      const listedCookie = listCookieRes.json().items[0]
      assert.equal(listedCookie.name, '主号')
      assert.equal(listedCookie.cookie_value, undefined)
      assert.equal(listedCookie.cookie_preview, undefined)

      // 校验数据库中实际存储的是密文而非明文
      const rawCookieRow = await prisma.bilibiliCookie.findUnique({
        where: { id: BigInt(listedCookie.id) },
        select: { cookie_value: true },
      })
      assert.ok(rawCookieRow)
      assert.ok(String(rawCookieRow.cookie_value).startsWith('enc:v1:'))
      assert.equal(String(rawCookieRow.cookie_value).includes('test_sessdata_123456'), false)

      // 详情查询：同样不返回 cookie_value / cookie_preview
      const detailCookieRes = await app.inject({
        method: 'GET',
        url: `/api/bilibili/cookies/${listedCookie.id}`,
        headers: { authorization: `Bearer ${token}` },
      })
      assert.equal(detailCookieRes.statusCode, 200)
      assert.equal(detailCookieRes.json().cookie_value, undefined)
      assert.equal(detailCookieRes.json().cookie_preview, undefined)

      // 跨用户隔离校验：其他账号无法查看、修改或删除当前用户的 Cookie
      const otherUser = `t${String(Date.now()).slice(-7)}b`
      try {
        const otherRegRes = await app.inject({
          method: 'POST',
          url: '/api/auth/register',
          payload: {
            username: otherUser,
            password: 'Password123',
            confirm_password: 'Password123',
          },
        })
        assert.equal(otherRegRes.statusCode, 201)
        const otherToken = otherRegRes.json().token

        const otherListRes = await app.inject({
          method: 'GET',
          url: '/api/bilibili/cookies',
          headers: { authorization: `Bearer ${otherToken}` },
        })
        assert.equal(otherListRes.statusCode, 200)
        assert.equal(otherListRes.json().total, 0)

        const otherGetRes = await app.inject({
          method: 'GET',
          url: `/api/bilibili/cookies/${listedCookie.id}`,
          headers: { authorization: `Bearer ${otherToken}` },
        })
        assert.equal(otherGetRes.statusCode, 404)

        const otherPutRes = await app.inject({
          method: 'PUT',
          url: `/api/bilibili/cookies/${listedCookie.id}`,
          headers: { authorization: `Bearer ${otherToken}` },
          payload: { name: '越权修改' },
        })
        assert.equal(otherPutRes.statusCode, 404)

        const otherDelRes = await app.inject({
          method: 'DELETE',
          url: `/api/bilibili/cookies/${listedCookie.id}`,
          headers: { authorization: `Bearer ${otherToken}` },
        })
        assert.equal(otherDelRes.statusCode, 404)
      } finally {
        await prisma.loginAttempt.deleteMany({
          where: { username: otherUser },
        })
        await prisma.user.deleteMany({
          where: { username: otherUser },
        })
      }

      // 拒绝通过 PUT 手动修改 cookie_value
      const rejectValueUpdateRes = await app.inject({
        method: 'PUT',
        url: `/api/bilibili/cookies/${listedCookie.id}`,
        headers: { authorization: `Bearer ${token}` },
        payload: {
          cookie_value: 'SESSDATA=manual_override;',
        },
      })
      assert.equal(rejectValueUpdateRes.statusCode, 422)

      // 更新元数据（名称、备注、启用状态）
      const updateCookieRes = await app.inject({
        method: 'PUT',
        url: `/api/bilibili/cookies/${listedCookie.id}`,
        headers: { authorization: `Bearer ${token}` },
        payload: {
          name: '主号-已更新',
          remark: '更新备注',
          is_active: false,
        },
      })
      assert.equal(updateCookieRes.statusCode, 200)
      assert.equal(updateCookieRes.json().name, '主号-已更新')
      assert.equal(updateCookieRes.json().is_active, false)

      // 删除 Cookie
      const deleteCookieRes = await app.inject({
        method: 'DELETE',
        url: `/api/bilibili/cookies/${listedCookie.id}`,
        headers: { authorization: `Bearer ${token}` },
      })
      assert.equal(deleteCookieRes.statusCode, 200)

      // 删除后再查返回 404
      const missingCookieRes = await app.inject({
        method: 'GET',
        url: `/api/bilibili/cookies/${listedCookie.id}`,
        headers: { authorization: `Bearer ${token}` },
      })
      assert.equal(missingCookieRes.statusCode, 404)
    } finally {
      const existingUser = await prisma.user.findUnique({
        where: { username: testUser },
        select: { id: true },
      })
      if (existingUser) {
        await prisma.bilibiliCookie.deleteMany({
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
