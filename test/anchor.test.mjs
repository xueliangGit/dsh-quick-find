import test from 'node:test'
import assert from 'node:assert/strict'
import { loadClient } from './load-client.mjs'

function nodes(list) {
  return { values: () => list[Symbol.iterator]() }
}

test('pickAnchorNode：取 anchorSeq 最大且不超过 targetSeq 的节点', async () => {
  const { pickAnchorNode } = await loadClient()
  const nodeSet = nodes([
    { key: '13:input-messageA', anchorSeq: 301, location: { kind: 'turn', turn: { turn: 26 } } },
    { key: '14:assistant-step26:1', anchorSeq: 406, location: { kind: 'step', turn: { turn: 26 }, step: { step: 1 } } },
    { key: '9:tool-callcall_x', anchorSeq: 695, location: { kind: 'step', turn: { turn: 29 }, step: { step: 2 } } },
  ])
  // 命中落在 406 这段里 → 应选 406 的节点，而不是更老的 301
  assert.deepEqual(pickAnchorNode(500, nodeSet), {
    nodeKey: '14:assistant-step26:1',
    anchorSeq: 406,
    turn: 26,
  })
  // 正好压在 695 上 → 选 695
  assert.equal(pickAnchorNode(695, nodes([
    { key: 'a', anchorSeq: 406, location: undefined },
    { key: 'b', anchorSeq: 695, location: undefined },
  ])).nodeKey, 'b')
})

test('pickAnchorNode：同一节点里挤多条事件仍只认那一个节点', async () => {
  const { pickAnchorNode } = await loadClient()
  // 折叠渲染：一段超长工具输出里 #301/#406/#695 共用 anchorSeq=301 的节点
  const nodeSet = nodes([{ key: '9:tool-callcall_x', anchorSeq: 301, location: undefined }])
  const a = pickAnchorNode(301, nodeSet)
  const b = pickAnchorNode(406, nodeSet)
  const c = pickAnchorNode(695, nodeSet)
  assert.equal(a.nodeKey, '9:tool-callcall_x')
  assert.equal(b.nodeKey, a.nodeKey)
  assert.equal(c.nodeKey, a.nodeKey)
})

test('pickAnchorNode：targetSeq 早于所有节点 / 输入非法 → null', async () => {
  const { pickAnchorNode } = await loadClient()
  const nodeSet = nodes([{ key: 'a', anchorSeq: 301, location: undefined }])
  assert.equal(pickAnchorNode(100, nodeSet), null)
  assert.equal(pickAnchorNode('301', nodeSet), null)
  assert.equal(pickAnchorNode(301, null), null)
  assert.equal(pickAnchorNode(301, undefined), null)
})

test('pickAnchorNode：无 location / 非数字 turn → turn 为 null，不影响 nodeKey', async () => {
  const { pickAnchorNode } = await loadClient()
  const got = pickAnchorNode(500, nodes([
    { key: 'k1', anchorSeq: 406, location: { kind: 'user', turn: { turn: 26 } } },
    { key: 'k2', anchorSeq: 410, location: { kind: 'step', turn: { turn: 'oops' } } },
  ]))
  assert.equal(got.nodeKey, 'k2')
  assert.equal(got.turn, null)
})
