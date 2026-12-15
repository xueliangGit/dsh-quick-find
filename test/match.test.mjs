import test from 'node:test'
import assert from 'node:assert/strict'
import { loadClient } from './load-client.mjs'

test('字面量匹配大小写不敏感，返回 [start, end] 区间', async () => {
  const { compileMatcher } = await loadClient()
  const matcher = compileMatcher('error', {})
  assert.equal(matcher.kind, 'literal')
  assert.deepEqual(matcher.find('Error and ERROR'), [[0, 5], [10, 15]])
})

test('空查询返回 idle', async () => {
  const { compileMatcher } = await loadClient()
  assert.equal(compileMatcher('   ', {}).kind, 'idle')
})

test('整词：英文拒绝子串命中', async () => {
  const { compileMatcher } = await loadClient()
  const matcher = compileMatcher('cat', { wholeWord: true })
  assert.deepEqual(matcher.find('cat concat'), [[0, 3]])
})

test('整词：中文按"相邻也是汉字则不算整词"处理', async () => {
  const { compileMatcher } = await loadClient()
  const matcher = compileMatcher('会话', { wholeWord: true })
  assert.deepEqual(matcher.find('会话 这一句话'), [[0, 2]])
  assert.deepEqual(matcher.find('本会话'), [])
})

test('整词：查询首尾在文本边界也算命中', async () => {
  const { compileMatcher } = await loadClient()
  assert.deepEqual(compileMatcher('dsh', { wholeWord: true }).find('dsh'), [[0, 3]])
})

test('正则：支持捕获与忽略大小写', async () => {
  const { compileMatcher } = await loadClient()
  const matcher = compileMatcher('err(or)?\\d+', { regex: true })
  assert.equal(matcher.kind, 'regex')
  assert.deepEqual(matcher.find('Error42 and error7'), [[0, 7], [12, 18]])
})

test('正则：语法错误返回 error 而不是抛异常', async () => {
  const { compileMatcher } = await loadClient()
  const matcher = compileMatcher('[unclosed', { regex: true })
  assert.equal(matcher.kind, 'error')
  assert.equal(typeof matcher.error, 'string')
  assert.deepEqual(matcher.find('anything'), [])
})

test('正则：零宽匹配不会死循环', async () => {
  const { compileMatcher } = await loadClient()
  const hits = compileMatcher('a*', { regex: true }).find('bbb', 10)
  assert.ok(Array.isArray(hits))
})