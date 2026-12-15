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

test('caseSensitive 下推：只认大小写完全一致的文本', async () => {
  const docs = [
    { seq: 1, type: 'user/message', surface: 'current', text: '帮我查下 Error 在哪', time: 1 },
    { seq: 2, type: 'assistant/message', surface: 'current', text: '这里有个 error', time: 2 },
    { seq: 3, type: 'user/message', surface: 'current', text: '再确认一下 error 的来源', time: 3 },
  ]
  const run = async (body) => {
    const handler = createEventsHandler(() => fakeSessionQuery(docs))
    const response = await handler(new Request('http://local/api/dsh-quick-find/events', {
      method: 'POST',
      body: JSON.stringify({ sessionId: 's-1', query: 'error', ...body }),
    }))
    return (await response.json()).items.map((item) => item.seq)
  }
  // 缺省（不区分大小写）：三条都命中，老行为不变
  assert.deepEqual(await run({}), [1, 2, 3])
  // 区分大小写：只留小写 error
  assert.deepEqual(await run({ caseSensitive: true }), [2, 3])
  // 整词也吃同一个 flag
  assert.deepEqual(await run({ caseSensitive: true, wholeWord: true }), [2, 3])
  assert.deepEqual(await run({ caseSensitive: false }), [1, 2, 3])
})

test('ordinal：按命中处数累计，超长事件的多处命中各占一个下标', async () => {
  const docs = [
    { seq: 1, type: 'user/message', surface: 'current', text: 'DSH 是什么，DSH 在哪', time: 1 },
    { seq: 2, type: 'tool/result', surface: 'current', text: 'export DSH=1; DSH=2; DSH=3', time: 2 },
    { seq: 3, type: 'assistant/message', surface: 'current', text: '最后再说一次 DSH', time: 3 },
  ]
  const handler = createEventsHandler(() => fakeSessionQuery(docs))
  const response = await handler(new Request('http://local/api/dsh-quick-find/events', {
    method: 'POST',
    body: JSON.stringify({ sessionId: 's-1', query: 'DSH', includeTools: true }),
  }))
  const payload = await response.json()
  // seq1 有两处 → 起点 0；seq2（工具输出）有三处 → 起点 2；seq3 一处 → 起点 5
  assert.deepEqual(payload.items.map((item) => [item.seq, item.ordinal, item.occurrences]), [
    [1, 0, 2],
    [2, 2, 3],
    [3, 5, 1],
  ])
  assert.equal(payload.total, 6)
})

test('ordinal：截断只砍条目，不砍下标（越靠后的条目下标仍准确）', async () => {
  const docs = [
    { seq: 1, type: 'user/message', surface: 'current', text: 'aa aa aa', time: 1 },
    { seq: 2, type: 'user/message', surface: 'current', text: 'aa', time: 2 },
    { seq: 3, type: 'user/message', surface: 'current', text: 'aa', time: 3 },
  ]
  const handler = createEventsHandler(() => fakeSessionQuery(docs))
  const response = await handler(new Request('http://local/api/dsh-quick-find/events', {
    method: 'POST',
    body: JSON.stringify({ sessionId: 's-1', query: 'aa', limit: 2 }),
  }))
  const payload = await response.json()
  assert.deepEqual(payload.items.map((item) => item.seq), [1, 2])
  assert.deepEqual(payload.items.map((item) => item.ordinal), [0, 3])
  assert.equal(payload.hasMore, true)
  assert.equal(payload.total, 5)
})

test('整词 + ordinal：只数整词命中', async () => {
  const docs = [
    { seq: 1, type: 'user/message', surface: 'current', text: 'cat concatenate cat', time: 1 },
    { seq: 2, type: 'user/message', surface: 'current', text: 'cats cat', time: 2 },
  ]
  const handler = createEventsHandler(() => fakeSessionQuery(docs))
  const response = await handler(new Request('http://local/api/dsh-quick-find/events', {
    method: 'POST',
    body: JSON.stringify({ sessionId: 's-1', query: 'cat', wholeWord: true }),
  }))
  const payload = await response.json()
  assert.deepEqual(payload.items.map((item) => [item.seq, item.ordinal, item.occurrences]), [
    [1, 0, 2],
    [2, 2, 1],
  ])
})

test('fromSeq：下标按窗口下界重新起算，窗口之前的条目不给下标', async () => {
  const docs = [
    { seq: 1, type: 'user/message', surface: 'current', text: 'AA AA', time: 1 },
    { seq: 3, type: 'user/message', surface: 'current', text: 'AA', time: 2 },
    { seq: 5, type: 'user/message', surface: 'current', text: 'AA AA AA', time: 3 },
  ]
  const handler = createEventsHandler(() => fakeSessionQuery(docs))
  const response = await handler(new Request('http://local/api/dsh-quick-find/events', {
    method: 'POST',
    body: JSON.stringify({ sessionId: 's-1', query: 'AA', fromSeq: 3 }),
  }))
  const payload = await response.json()
  // seq1 在窗口之前 → 无下标；窗口内从 0 起算：seq3 = 0，seq5 = 1
  assert.deepEqual(payload.items.map((item) => [item.seq, item.ordinal]), [
    [1, null],
    [3, 0],
    [5, 1],
  ])
  assert.equal(payload.total, 4)
  assert.equal(payload.fromSeq, 3)
})
