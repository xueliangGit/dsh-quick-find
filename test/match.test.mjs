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