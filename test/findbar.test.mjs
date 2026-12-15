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