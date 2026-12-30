/**
 * 纯 JS NLP 分析与相关性计算服务（无 Python 依赖）。
 * 基于 Node.js 内置 Intl.Segmenter（中文分词）+ 情感词典 + TF-IDF 余弦相似度实现：
 * 1. 弹幕情感分析与字幕关键词提取
 * 2. 学习方向查询分类（关键词命中 + TF-IDF 相似度）
 * 3. 单视频与查询词的匹配度计算
 */

import {
  getConfigFloat,
  loadCategoriesConfig,
  loadRecommendConfig,
} from '../config.js'

const zhSegmenter = new Intl.Segmenter('zh-CN', { granularity: 'word' })

const STOPWORDS = new Set([
  '的', '了', '是', '我', '你', '他', '她', '它', '我们', '你们', '他们',
  '这', '那', '就', '都', '也', '还', '有', '没', '在', '上', '下', '不',
  '一个', '这个', '那个', '什么', '怎么', '为什么', '因为', '所以', '然后',
  '如果', '可以', '就是', '但是', '而且', '自己', '大家', '老师', '同学',
  '这里', '那里', '这样', '那样', '时候', '现在', '已经', '还是',
  '的话', '东西', '比如说', '应该', '其实', '是不是', '那么', '一下',
  '进行', '使用', '通过', '非常', '比较', '主要', '相关', '一些', '需要',
])

const PREFERRED_SUBTITLE_LANGUAGES = ['ai-zh', 'zh-CN', 'zh-Hans', 'zh']

const POSITIVE_WORDS = [
  '清楚', '明白', '懂了', '听懂', '有用', '详细', '感谢', '谢谢', '厉害',
  '清晰', '通俗', '易懂', '不错', '优秀', '好用', '点赞', '收藏', '学到了',
  '干货', '实用', '讲得好', '太棒', '牛逼', '精彩', '透彻', '宝藏', '硬核',
  '赞', '好', '棒', '强', '稳',
]

const NEGATIVE_WORDS = [
  '不懂', '没听懂', '看不懂', '模糊', '错误', '不清楚', '废话', '太慢',
  '快进', '啰嗦', '不好', '太差', '没用', '失望', '退钱', '别误人', '误导',
  '听不懂', '讲得差', '混乱', '跳过', '水视频', '敷衍', '卡顿', '差',
]

/**
 * 使用 Intl.Segmenter 对中英文混合文本进行分词，返回小写词项数组。
 * @param {string} rawText
 * @returns {string[]}
 */
export function tokenizeText(rawText) {
  const text = String(rawText || '').toLowerCase()
  if (!text.trim()) {
    return []
  }

  const tokens = []
  for (const segment of zhSegmenter.segment(text)) {
    if (!segment.isWordLike) {
      continue
    }
    const word = segment.segment.trim()
    if (!word) {
      continue
    }
    tokens.push(word)
  }

  return tokens
}

/**
 * 构建语料库的 IDF 词典与文档归一化 TF-IDF 向量。
 * @param {string[][]} docsTokens
 */
function buildTfIdfModel(docsTokens) {
  const docCount = docsTokens.length
  const docFreq = new Map()

  for (const tokens of docsTokens) {
    const unique = new Set(tokens)
    for (const token of unique) {
      docFreq.set(token, (docFreq.get(token) || 0) + 1)
    }
  }

  const idf = new Map()
  for (const [token, df] of docFreq.entries()) {
    // 与 scikit-learn TfidfVectorizer(smooth_idf=True) 保持一致的平滑 IDF 公式
    idf.set(token, Math.log((1 + docCount) / (1 + df)) + 1)
  }

  const docVectors = []
  for (const tokens of docsTokens) {
    docVectors.push(vectorizeTokens(tokens, idf))
  }

  return { idf, docVectors }
}

/**
 * 把词项数组转为 L2 归一化后的 TF-IDF 稀疏向量。
 * @param {string[]} tokens
 * @param {Map<string, number>} idf
 * @returns {Map<string, number>}
 */
function vectorizeTokens(tokens, idf) {
  const tf = new Map()
  for (const token of tokens) {
    if (!idf.has(token)) {
      continue
    }
    tf.set(token, (tf.get(token) || 0) + 1)
  }

  const vec = new Map()
  let normSquared = 0
  for (const [token, count] of tf.entries()) {
    const weight = count * (idf.get(token) || 1)
    vec.set(token, weight)
    normSquared += weight * weight
  }

  if (normSquared <= 0) {
    return vec
  }

  const norm = Math.sqrt(normSquared)
  for (const [token, weight] of vec.entries()) {
    vec.set(token, weight / norm)
  }
  return vec
}

/**
 * 计算两个已 L2 归一化稀疏向量的余弦相似度。
 * @param {Map<string, number>} vecA
 * @param {Map<string, number>} vecB
 * @returns {number}
 */
function cosineSimilarity(vecA, vecB) {
  if (vecA.size === 0 || vecB.size === 0) {
    return 0
  }

  let smaller = vecA
  let larger = vecB
  if (vecA.size > vecB.size) {
    smaller = vecB
    larger = vecA
  }

  let dot = 0
  for (const [token, weightA] of smaller.entries()) {
    const weightB = larger.get(token)
    if (weightB !== undefined) {
      dot += weightA * weightB
    }
  }
  return dot
}

/**
 * 对单条弹幕进行情感分类（positive | negative | neutral）。
 * @param {string} rawText
 * @returns {'positive' | 'negative' | 'neutral'}
 */
function classifyDanmakuSentiment(rawText) {
  const text = String(rawText || '').trim()
  if (!text) {
    return 'neutral'
  }

  let negativeHits = 0
  for (const word of NEGATIVE_WORDS) {
    if (text.includes(word)) {
      negativeHits += 1
    }
  }

  let positiveHits = 0
  for (const word of POSITIVE_WORDS) {
    if (text.includes(word)) {
      positiveHits += 1
    }
  }

  if (positiveHits > negativeHits) {
    return 'positive'
  }
  if (negativeHits > positiveHits) {
    return 'negative'
  }
  return 'neutral'
}

/**
 * 从字幕全文中提取前 topK 个高频关键词（过滤停用词与单字噪音）。
 * @param {string} text
 * @param {number} [topK]
 * @returns {string[]}
 */
export function extractTextKeywords(text, topK = 20) {
  if (!text || !text.trim()) {
    return []
  }

  const tokens = tokenizeText(text)
  const counts = new Map()
  for (const token of tokens) {
    if (STOPWORDS.has(token)) {
      continue
    }
    if (token.length < 2) {
      continue
    }
    if (/^\d+$/.test(token)) {
      continue
    }
    counts.set(token, (counts.get(token) || 0) + 1)
  }

  const ranked = Array.from(counts.entries())
  ranked.sort((left, right) => {
    if (right[1] !== left[1]) {
      return right[1] - left[1]
    }
    return right[0].length - left[0].length
  })

  const result = []
  for (const [word] of ranked.slice(0, topK)) {
    result.push(word)
  }
  return result
}

/**
 * 纯 JS 计算视频弹幕情感与字幕关键词/分类提示。
 * @param {string} _bvid
 * @param {string[]} danmakuContents
 * @param {Array<{ language: string, content: string }>} subtitleItems
 */
export async function analyzeVideoContent(_bvid, danmakuContents, subtitleItems) {
  let safeDanmaku = []
  if (Array.isArray(danmakuContents)) {
    safeDanmaku = danmakuContents
  }
  let safeSubtitles = []
  if (Array.isArray(subtitleItems)) {
    safeSubtitles = subtitleItems
  }

  let sentiment = null
  const danmakuCount = safeDanmaku.length
  if (danmakuCount > 0) {
    const textCounts = new Map()
    for (const rawText of safeDanmaku) {
      const text = rawText || ''
      textCounts.set(text, (textCounts.get(text) || 0) + 1)
    }

    let positiveTotal = 0
    let negativeTotal = 0
    for (const [uniqueText, freq] of textCounts.entries()) {
      const label = classifyDanmakuSentiment(uniqueText)
      if (label === 'positive') {
        positiveTotal += freq
      } else if (label === 'negative') {
        negativeTotal += freq
      }
    }

    const positiveRatio = positiveTotal / danmakuCount
    const negativeRatio = negativeTotal / danmakuCount
    sentiment = Math.round(((positiveRatio - negativeRatio + 1) / 2) * 100000) / 100000
  }

  let keywordsText = null
  let subtitleCount = 0
  let categoryHint = null

  if (safeSubtitles.length > 0) {
    let selectedRows = null
    for (const language of PREFERRED_SUBTITLE_LANGUAGES) {
      const matched = []
      for (const row of safeSubtitles) {
        if ((row.language || '') === language) {
          matched.push(row)
        }
      }
      if (matched.length > 0) {
        selectedRows = matched
        break
      }
    }
    if (selectedRows === null) {
      selectedRows = [safeSubtitles[0]]
    }

    subtitleCount = selectedRows.length
    const lines = []
    for (const row of selectedRows) {
      lines.push(row.content || '')
    }
    const fullText = lines.join('\n')
    const keywords = extractTextKeywords(fullText, 20)
    keywordsText = keywords.join(',')

    if (keywords.length > 0) {
      const { categories } = loadCategoriesConfig()
      let bestCategory = null
      let bestHit = 0
      for (const category of categories) {
        if (category.id === 'other') {
          continue
        }
        let words = []
        if (Array.isArray(category.keywords)) {
          words = category.keywords
        }
        const lowerWords = new Set()
        for (const word of words) {
          lowerWords.add(String(word || '').toLowerCase())
        }

        let hit = 0
        for (const kw of keywords) {
          if (lowerWords.has(kw.toLowerCase())) {
            hit += 1
          }
        }
        if (hit > bestHit) {
          bestHit = hit
          bestCategory = category.name || null
        }
      }
      categoryHint = bestCategory
    }
  }

  return {
    ok: true,
    sentiment,
    danmaku_count: danmakuCount,
    keywords: keywordsText,
    subtitle_count: subtitleCount,
    category_hint: categoryHint,
  }
}

/**
 * 使用 TF-IDF 相似度与关键词命中识别用户查询词的学习方向分类。
 * @param {string} rawQuery
 */
export async function classifyQuery(rawQuery) {
  const query = String(rawQuery || '')
  const { categories } = loadCategoriesConfig()
  const recommendConfig = loadRecommendConfig()
  const keywordWeight = getConfigFloat(recommendConfig, 'classification', 'keyword_weight', 0.5)
  const similarityWeight = getConfigFloat(recommendConfig, 'classification', 'similarity_weight', 0.5)

  const targets = []
  const docsTokens = []
  for (const category of categories) {
    if (category.id === 'other') {
      continue
    }
    let keywords = []
    if (Array.isArray(category.keywords)) {
      keywords = category.keywords
    }
    const lowerKeywords = []
    for (const word of keywords) {
      lowerKeywords.push(String(word || '').toLowerCase())
    }
    const targetText = [
      category.name || '',
      category.description || '',
      ...keywords,
    ].join(' ')

    targets.push({ category, lowerKeywords })
    docsTokens.push(tokenizeText(targetText))
  }

  if (targets.length === 0) {
    return {
      ok: true,
      category: {
        id: 'other',
        name: '其他学习',
      },
      candidates: [],
    }
  }

  const { idf, docVectors } = buildTfIdfModel(docsTokens)
  const queryVector = vectorizeTokens(tokenizeText(query), idf)
  const queryLower = query.toLowerCase()

  const scored = []
  for (let index = 0; index < targets.length; index += 1) {
    const { category, lowerKeywords } = targets[index]
    const similarity = cosineSimilarity(queryVector, docVectors[index])

    let hits = 0
    for (const word of lowerKeywords) {
      if (word && queryLower.includes(word)) {
        hits += 1
      }
    }
    let denominator = lowerKeywords.length
    if (denominator < 1) {
      denominator = 1
    }
    const keywordScore = Math.min(hits / denominator, 1.0)
    const totalScore = keywordWeight * keywordScore + similarityWeight * similarity

    scored.push({ category, score: totalScore })
  }

  scored.sort((left, right) => right.score - left.score)

  const topCategory = scored[0].category
  const candidates = []
  for (const entry of scored.slice(0, 3)) {
    candidates.push({
      id: entry.category.id,
      name: entry.category.name,
    })
  }

  return {
    ok: true,
    category: {
      id: topCategory.id,
      name: topCategory.name,
    },
    candidates,
  }
}

/**
 * 使用 TF-IDF 余弦相似度计算单个视频与查询词的匹配度分（0 到 1）。
 * @param {{ query?: string, video_text?: string }} payload
 */
export async function computeRelevance(payload) {
  const query = String((payload && payload.query) || '').trim()
  const videoText = String((payload && payload.video_text) || '').trim()
  if (!query || !videoText) {
    return { ok: true, relevance_score: 0.0 }
  }

  const queryTokens = tokenizeText(query)
  const videoTokens = tokenizeText(videoText)
  if (queryTokens.length === 0 || videoTokens.length === 0) {
    return { ok: true, relevance_score: 0.0 }
  }

  const { docVectors } = buildTfIdfModel([queryTokens, videoTokens])
  const score = cosineSimilarity(docVectors[0], docVectors[1])
  const rounded = Math.round(score * 10000) / 10000

  return {
    ok: true,
    relevance_score: rounded,
  }
}
