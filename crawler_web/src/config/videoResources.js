export const VIDEO_TYPES = [
  { id: 'info', label: '视频信息' },
  { id: 'comments', label: '一级评论' },
  { id: 'danmaku', label: '视频弹幕' },
  { id: 'subtitles', label: '视频字幕' },
]

// 各子类型独立定义列；未识别的新字段仍按原字段名展示。
export const RESOURCE_FIELDS = {
  comments: {
    message: '评论内容',
    user_name: '用户名',
    like_count: '点赞数',
    reply_count: '回复数',
    ctime: '发布时间',
    ip_location: 'IP 属地',
    rpid: '评论 ID',
    bvid: 'BV 号',
    mid: '用户 MID',
    user_level: '用户等级',
    sex: '性别',
    vip: '会员标记',
    ctime_text: '发布时间文本',
    state: '状态',
    image_urls: '图片地址',
  },
  danmaku: {
    content: '弹幕内容',
    time_text: '视频时间',
    time_seconds: '视频时间（秒）',
    send_time: '发送时间',
    weight: '权重',
    id: '弹幕 ID',
    bvid: 'BV 号',
    hash: '用户哈希',
    pool: '弹幕池',
  },
  subtitles: {
    content: '字幕内容',
    page: '分 P',
    language_name: '语言',
    language: '语言代码',
    start_time: '开始时间（秒）',
    end_time: '结束时间（秒）',
    cid: '分 P CID',
    id: '字幕 ID',
    bvid: 'BV 号',
  },
}
