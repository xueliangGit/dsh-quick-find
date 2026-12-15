import test from 'node:test'
import assert from 'node:assert/strict'
import { createEventsHandler } from '../index.js'

function fakeSessionQuery(docs) {
  return {
    calls: [],
    async filterEvents(sessionId, filters) {
      this.calls.push({ sessionId, filters })
      return docs
    },
  }
}

test('只取对话文本，按 seq 升序，生成片段', async () => {
  const docs = [
    { seq: 3, type: 'assistant/message', surface: 'current', text: '先跑一下构建看看报错', time: 1 },
    { seq: 1, type: 'user/message', surface: 'current', text: '帮我查下 error 在哪', time: 2 },
    { seq: 2, type: 'tool/result', surface: 'current', text: 'error: not found', time: 3 },
  ]
  const sessionQuery = fakeSessionQuery(docs)
  const handler = createEventsHandler(() => sessionQuery)
  const response = await handler(new Request('http://local/api/dsh-quick-find/events', {
    method: 'POST',
    body: JSON.stringify({ sessionId: 's-1', query: 'error' }),
  }))
  const payload = await response.json()
  assert.equal(response.status, 200)
  assert.deepEqual(payload.items.map((item) => item.seq), [1])
  assert.equal(payload.items[0].role, 'user')
  assert.match(payload.items[0].snippet, /error/)
  assert.equal(typeof payload.elapsedMs, 'number')
})

test('includeTools 为真时纳入工具输出', async () => {
  const docs = [{ seq: 2, type: 'tool/result', surface: 'current', text: 'error: not found', time: 3 }]
  const handler = createEventsHandler(() => fakeSessionQuery(docs))
  const response = await handler(new Request('http://local/api/dsh-quick-find/events', {
    method: 'POST',
    body: JSON.stringify({ sessionId: 's-1', query: 'error', includeTools: true }),
  }))
  const payload = await response.json()
  assert.equal(payload.items.length, 1)
  assert.equal(payload.items[0].role, 'tool')
})

test('缺 sessionId 或空 query 返回 400', async () => {
  const handler = createEventsHandler(() => fakeSessionQuery([]))
  const missing = await handler(new Request('http://local/x', { method: 'POST', body: '{}' }))
  assert.equal(missing.status, 400)
  const empty = await handler(new Request('http://local/x', {
    method: 'POST',
    body: JSON.stringify({ sessionId: 's-1', query: '  ' }),
  }))
  assert.equal(empty.status, 400)
})

test('sessionQuery 不可用返回 501', async () => {
  const handler = createEventsHandler(() => undefined)
  const response = await handler(new Request('http://local/x', {
    method: 'POST',
    body: JSON.stringify({ sessionId: 's-1', query: 'x' }),
  }))
  assert.equal(response.status, 501)
})
test('wholeWord: true 时 concatenate 不命中、` cat ` 命中', async () => {
  const docs = [
    { seq: 1, type: 'user/message', surface: 'current', text: 'concatenate', time: 1 },
    { seq: 2, type: 'user/message', surface: 'current', text: 'a cat sat', time: 2 },
  ]
  const handler = createEventsHandler(() => fakeSessionQuery(docs))
  const response = await handler(new Request('http://local/x', {
    method: 'POST',
    body: JSON.stringify({ sessionId: 's-1', query: 'cat', wholeWord: true }),
  }))
  const payload = await response.json()
  assert.deepEqual(payload.items.map((item) => item.seq), [2])
})
