// 把秒数格式化为时:分:秒，小时不按 24 小时截断。
export function formatDuration(value) {
  if (value === null || value === undefined || value === '') {
    return '—'
  }
  const numeric = Number(value)
  if (!Number.isFinite(numeric) || numeric < 0) {
    return String(value)
  }
  const totalSeconds = Math.floor(numeric)
  const hours = Math.floor(totalSeconds / 3600)
  const minutes = Math.floor((totalSeconds % 3600) / 60)
  const seconds = totalSeconds % 60
  const parts = [
    String(hours).padStart(2, '0'),
    String(minutes).padStart(2, '0'),
    String(seconds).padStart(2, '0'),
  ]
  return parts.join(':')
}
