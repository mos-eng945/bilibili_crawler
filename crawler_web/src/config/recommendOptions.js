export const DURATION_OPTIONS = [
  { value: 'all', label: '时长不限', min: null, max: null },
  { value: 'short', label: '10 分钟内', min: 0, max: 600 },
  { value: 'medium', label: '10～30 分钟', min: 600, max: 1800 },
  { value: 'long', label: '30 分钟以上', min: 1800, max: null },
]

export const DEFAULT_RECOMMEND_WEIGHTS = {
  semantic_similarity: 0.5,
  popularity: 0.1,
  sentiment: 0.2,
  comment_quality: 0.2,
}

export const WEIGHT_PRESETS = [
  {
    key: 'balanced',
    label: '均衡推荐',
    weights: {
      semantic_similarity: 0.5,
      popularity: 0.1,
      sentiment: 0.2,
      comment_quality: 0.2,
    },
  },
  {
    key: 'relevance',
    label: '内容相关优先',
    weights: {
      semantic_similarity: 0.7,
      popularity: 0.05,
      sentiment: 0.125,
      comment_quality: 0.125,
    },
  },
  {
    key: 'reputation',
    label: '口碑干货优先',
    weights: {
      semantic_similarity: 0.3,
      popularity: 0.1,
      sentiment: 0.3,
      comment_quality: 0.3,
    },
  },
  {
    key: 'popular',
    label: '热门教程优先',
    weights: {
      semantic_similarity: 0.35,
      popularity: 0.35,
      sentiment: 0.15,
      comment_quality: 0.15,
    },
  },
]

export const WEIGHT_FIELDS = [
  { key: 'semantic_similarity', label: '内容相关度' },
  { key: 'popularity', label: '视频热度' },
  { key: 'sentiment', label: '弹幕情感' },
  { key: 'comment_quality', label: '评论质量' },
]

export function resolveDurationRange(presetValue) {
  for (const option of DURATION_OPTIONS) {
    if (option.value === presetValue) {
      return {
        durationMin: option.min,
        durationMax: option.max,
      }
    }
  }

  return {
    durationMin: null,
    durationMax: null,
  }
}

export function normalizeRecommendWeights(rawWeights) {
  const source = rawWeights || DEFAULT_RECOMMEND_WEIGHTS
  const semantic = Number(source.semantic_similarity) || 0
  const popularity = Number(source.popularity) || 0
  const sentiment = Number(source.sentiment) || 0
  const commentQuality = Number(source.comment_quality) || 0
  const total = semantic + popularity + sentiment + commentQuality

  if (total <= 0) {
    return { ...DEFAULT_RECOMMEND_WEIGHTS }
  }

  return {
    semantic_similarity: Number((semantic / total).toFixed(4)),
    popularity: Number((popularity / total).toFixed(4)),
    sentiment: Number((sentiment / total).toFixed(4)),
    comment_quality: Number((commentQuality / total).toFixed(4)),
  }
}
