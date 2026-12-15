import assert from 'node:assert/strict'
import { test } from 'node:test'
import { formatDuration } from '../src/utils/timeFormat.js'

test('秒数格式化为时:分:秒，小时可以超过 24', () => {
  assert.equal(formatDuration(0), '00:00:00')
  assert.equal(formatDuration(59), '00:00:59')
  assert.equal(formatDuration(61), '00:01:01')
  assert.equal(formatDuration(3661), '01:01:01')
  assert.equal(formatDuration(505364), '140:22:44')
})

test('跨小时时长和字幕小数秒按秒显示，非法值保持可读', () => {
  assert.equal(formatDuration('3661.9'), '01:01:01')
  assert.equal(formatDuration(null), '—')
  assert.equal(formatDuration(undefined), '—')
  assert.equal(formatDuration(-1), '-1')
  assert.equal(formatDuration('abc'), 'abc')
})
