// 数据分析指标的中文字段名与表格列定义。
export const ANALYSIS_FIELD_LABELS = {
  bvid: 'BV 号',
  popularity: '基础热度',
  sentiment: '弹幕情感评分',
  comment_quality: '评论质量评分',
  danmaku_count: '弹幕数',
  comment_count: '评论数',
  subtitle_count: '字幕分段数',
  category_hint: '分类提示',
}

export const ANALYSIS_COLUMNS = [
  { key: 'field', label: '指标', width: '160px' },
  { key: 'value', label: '内容' },
]

export const ANALYSIS_KEYWORD_COLUMNS = [
  { key: 'word', label: '关键词' },
  { key: 'weight', label: '权重' },
]
