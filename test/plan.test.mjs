import test from 'node:test'
import assert from 'node:assert/strict'
import { loadClient } from './load-client.mjs'

const hits = [
  { seq: 1, snippet: 'a' },
  { seq: 5, snippet: 'b' },
  { seq: 9, snippet: 'c' },
]

test('窗口内/前/后三段分区，且保持 seq 升序', async () => {
  const { splitByWindow } = await loadClient()
  const result = splitByWindow(hits, 4, 8)
  assert.deepEqual(result.inside.map((hit) => hit.seq), [5])
  assert.deepEqual(result.before.map((hit) => hit.seq), [1])
  assert.deepEqual(result.after.map((hit) => hit.seq), [9])
})

test('窗口未知（null）时全部归入 unknown', async () => {
  const { splitByWindow } = await loadClient()
  const result = splitByWindow(hits, null, null)
  assert.equal(result.inside.length, 0)
  assert.equal(result.unknown.length, 3)
})

test('空命中不报错', async () => {
  const { splitByWindow } = await loadClient()
  assert.deepEqual(splitByWindow([], 1, 2), { inside: [], before: [], after: [], unknown: [] })
})