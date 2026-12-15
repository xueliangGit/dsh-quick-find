import test from 'node:test'
import assert from 'node:assert/strict'
import { loadClient } from './load-client.mjs'

const DEFAULTS = { wholeWord: false, regex: false, includeTools: false, autoGlobal: true }

test('偏好：缺失/损坏值回默认，autoGlobal 默认开', async () => {
  const { normalizePrefs } = await loadClient()
  assert.deepEqual(normalizePrefs(null), DEFAULTS)
  assert.deepEqual(normalizePrefs('broken'), DEFAULTS)
  assert.deepEqual(normalizePrefs({}), DEFAULTS)
})

test('偏好：只接受布尔真值，autoGlobal 仅显式 false 才关', async () => {
  const { normalizePrefs } = await loadClient()
  assert.deepEqual(normalizePrefs({ wholeWord: 1, regex: 'yes', includeTools: true, autoGlobal: false }), {
    wholeWord: false,
    regex: false,
    includeTools: true,
    autoGlobal: false,
  })
  assert.equal(normalizePrefs({ autoGlobal: 0 }).autoGlobal, true)
})

test('偏好合并：只改传入的键，未知键丢弃', async () => {
  const { mergePrefs } = await loadClient()
  assert.deepEqual(mergePrefs({}, { regex: true }), { ...DEFAULTS, regex: true })
  assert.deepEqual(mergePrefs({ wholeWord: true }, { includeTools: true }), {
    wholeWord: true,
    regex: false,
    includeTools: true,
    autoGlobal: true,
  })
  assert.deepEqual(mergePrefs({}, { bogus: true }), DEFAULTS)
  assert.deepEqual(mergePrefs(null, null), DEFAULTS)
})

test('片段高亮：命中处切段，前后保留', async () => {
  const { segmentSnippet } = await loadClient()
  assert.deepEqual(segmentSnippet('see error here', 'error', {}), [
    { text: 'see ', hit: false },
    { text: 'error', hit: true },
    { text: ' here', hit: false },
  ])
})

test('片段高亮：多命中与首尾命中', async () => {
  const { segmentSnippet } = await loadClient()
  assert.deepEqual(segmentSnippet('ab ab', 'ab', {}), [
    { text: 'ab', hit: true },
    { text: ' ', hit: false },
    { text: 'ab', hit: true },
  ])
})

test('片段高亮：无命中/空串/坏正则都退化为单段不报错', async () => {
  const { segmentSnippet } = await loadClient()
  assert.deepEqual(segmentSnippet('nothing here', 'error', {}), [{ text: 'nothing here', hit: false }])
  assert.deepEqual(segmentSnippet('', 'error', {}), [])
  assert.deepEqual(segmentSnippet('x', '', {}), [{ text: 'x', hit: false }])
  assert.deepEqual(segmentSnippet('a[b', '[', { regex: true }), [{ text: 'a[b', hit: false }])
})

test('片段高亮：整词只标记整词命中', async () => {
  const { segmentSnippet } = await loadClient()
  assert.deepEqual(segmentSnippet('concat cat', 'cat', { wholeWord: true }), [
    { text: 'concat ', hit: false },
    { text: 'cat', hit: true },
  ])
})
test('全局层延迟：⌘Enter 不受「自动搜历史」开关影响（B1）', async () => {
  const { globalDelay } = await loadClient()
  // 关了自动检索，手动触发仍然 0ms 直发
  assert.equal(globalDelay({ urgent: true, autoGlobal: false, regex: false }), 0)
  assert.equal(globalDelay({ urgent: true, autoGlobal: true, regex: false }), 0)
})

test('全局层延迟：自动检索走 180ms，关闭时按兵不动', async () => {
  const { globalDelay } = await loadClient()
  assert.equal(globalDelay({ urgent: false, autoGlobal: true, regex: false }), 180)
  assert.equal(globalDelay({ urgent: false, autoGlobal: false, regex: false }), null)
})

test('全局层延迟：正则态彻底禁用历史检索', async () => {
  const { globalDelay } = await loadClient()
  assert.equal(globalDelay({ urgent: true, autoGlobal: true, regex: true }), null)
  assert.equal(globalDelay({}), null)
})

test('全局层降级：501 说"宿主不支持"，其余一律"不可用"', async () => {
  const { globalFailureStatus } = await loadClient()
  assert.equal(globalFailureStatus(501), 'unsupported')
  for (const statusCode of [400, 404, 500, 502, undefined, null]) {
    assert.equal(globalFailureStatus(statusCode), 'failed')
  }
})
