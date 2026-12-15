import test from 'node:test'
import assert from 'node:assert/strict'
import { loadClient } from './load-client.mjs'

const entry = (seq) => ({ event: { seq } })

test('窗口：按 entries 读出首尾 seq', async () => {
  const { windowFromSnapshot } = await loadClient()
  assert.deepEqual(windowFromSnapshot({ entries: [entry(3), entry(4), entry(9)], hasMore: true }), {
    from: 3,
    to: 9,
    hasMore: true,
  })
})

test('窗口：entries 乱序也取最小/最大', async () => {
  const { windowFromSnapshot } = await loadClient()
  assert.deepEqual(windowFromSnapshot({ entries: [entry(9), entry(3), entry(5)], hasMore: false }), {
    from: 3,
    to: 9,
    hasMore: false,
  })
})

test('窗口：空快照/缺字段得出未知窗口，hasMore 默认 true', async () => {
  const { windowFromSnapshot } = await loadClient()
  assert.deepEqual(windowFromSnapshot(null), { from: null, to: null, hasMore: true })
  assert.deepEqual(windowFromSnapshot({}), { from: null, to: null, hasMore: true })
  assert.deepEqual(windowFromSnapshot({ entries: [] }), { from: null, to: null, hasMore: true })
})

test('窗口：跳过没有 seq 的 entry，不让坏数据毁掉区间', async () => {
  const { windowFromSnapshot } = await loadClient()
  const result = windowFromSnapshot({ entries: [{}, entry(7), { event: { seq: 'x' } }], hasMore: true })
  assert.deepEqual(result, { from: 7, to: 7, hasMore: true })
})

test('定位：窗口内不需要加载', async () => {
  const { locateAction } = await loadClient()
  const window = { from: 10, to: 20, hasMore: true }
  assert.equal(locateAction(10, window), 'inside')
  assert.equal(locateAction(15, window), 'inside')
  assert.equal(locateAction(20, window), 'inside')
})

test('定位：比窗口老且还有更早的页 → 可加载', async () => {
  const { locateAction } = await loadClient()
  assert.equal(locateAction(9, { from: 10, to: 20, hasMore: true }), 'load')
})

test('定位：上界读不到（to=null）时仍按下界判断，不退化成"窗口未知"', async () => {
  const { locateAction } = await loadClient()
  // 只有 baseSeq 可用：比它老 → 要加载；比它新 → 当作在窗口内
  assert.equal(locateAction(9, { from: 10, to: null, hasMore: true }), 'load')
  assert.equal(locateAction(12, { from: 10, to: null, hasMore: true }), 'inside')
  assert.equal(locateAction(9, { from: 10, to: null, hasMore: false }), 'head')
  // 连下界都没有：只能诚实报 unknown，由调用方降级（试一次 load + 提示）
  assert.equal(locateAction(9, { from: null, to: null, hasMore: true }), 'unknown')
})

test('定位：比窗口老但已到日志头 → 到顶了', async () => {
  const { locateAction } = await loadClient()
  assert.equal(locateAction(9, { from: 10, to: 20, hasMore: false }), 'head')
})

test('定位：比窗口新 → 不需要加载', async () => {
  const { locateAction } = await loadClient()
  assert.equal(locateAction(21, { from: 10, to: 20, hasMore: true }), 'after')
})

test('定位：窗口未知或 seq 非法 → unknown', async () => {
  const { locateAction } = await loadClient()
  assert.equal(locateAction(5, { from: null, to: null, hasMore: true }), 'unknown')
  assert.equal(locateAction(5, null), 'unknown')
  assert.equal(locateAction(Number.NaN, { from: 1, to: 2, hasMore: true }), 'unknown')
  assert.equal(locateAction('5', { from: 1, to: 2, hasMore: true }), 'unknown')
})

test('进度：目标进了新窗口 → covered', async () => {
  const { loadProgress } = await loadClient()
  assert.equal(loadProgress({ from: 100, to: 200 }, { from: 40, to: 200 }, 40), 'covered')
  assert.equal(loadProgress({ from: 100, to: 200 }, { from: 40, to: 200 }, 70), 'covered')
})

test('进度：窗口前移但没覆盖目标 → advanced', async () => {
  const { loadProgress } = await loadClient()
  assert.equal(loadProgress({ from: 100, to: 200 }, { from: 60, to: 200 }, 10), 'advanced')
})

test('进度：窗口没动 → stalled', async () => {
  const { loadProgress } = await loadClient()
  assert.equal(loadProgress({ from: 100, to: 200 }, { from: 100, to: 200 }, 10), 'stalled')
  assert.equal(loadProgress({ from: null, to: null }, { from: null, to: null }, 10), 'stalled')
})

test('进度：加载前窗口未知、加载后有了窗口也算前进', async () => {
  const { loadProgress } = await loadClient()
  assert.equal(loadProgress({ from: null, to: null }, { from: 30, to: 200 }, 10), 'advanced')
})

test('状态机：目标被覆盖 → done（即使宿主还在翻页）', async () => {
  const { planLoad } = await loadClient()
  assert.equal(planLoad({ from: 100, to: 200 }, { from: 40, to: 200 }, 40, true, 1), 'done')
  assert.equal(planLoad({ from: 100, to: 200 }, { from: 40, to: 200 }, 70, false, 1), 'done')
})

test('状态机：窗口前移但没覆盖 → done（已算前进，交给用户再点）', async () => {
  const { planLoad } = await loadClient()
  assert.equal(planLoad({ from: 100, to: 200 }, { from: 60, to: 200 }, 10, true, 1), 'done')
})

test('状态机：宿主仍在翻页 → retry，重试后仍然忙 → slow', async () => {
  const { planLoad } = await loadClient()
  assert.equal(planLoad({ from: 100, to: 200 }, { from: 100, to: 200 }, 10, true, 1), 'retry')
  assert.equal(planLoad({ from: 100, to: 200 }, { from: 100, to: 200 }, 10, true, 2), 'slow')
})

test('状态机：不忙也没进展 → 复查，耗尽即 stalled', async () => {
  const { planLoad } = await loadClient()
  assert.equal(planLoad({ from: 100, to: 200 }, { from: 100, to: 200 }, 10, false, 1), 'stalled')
  assert.equal(planLoad({ from: null, to: null }, { from: null, to: null }, 10, false, 2), 'stalled')
})

test('__test 导出只增不减', async () => {
  const api = await loadClient()
  for (const name of [
    'compileMatcher',
    'foldCase',
    'splitByWindow',
    'normalizePrefs',
    'mergePrefs',
    'segmentSnippet',
    'globalDelay',
  ]) {
    assert.equal(typeof api[name], 'function', 'missing ' + name)
  }
  for (const name of ['windowFromSnapshot', 'locateAction', 'loadProgress', 'planLoad']) {
    assert.equal(typeof api[name], 'function', 'missing ' + name)
  }
})
