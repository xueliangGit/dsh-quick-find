# dsh-quick-find 0.2.0「全能搜索」实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 让 `dsh-quick-find` 从"只搜界面上已渲染的内容"升级为"毫秒级定位 + 后台补齐全历史 + 其他会话"，全程零 token。

**Architecture:** 双速。已渲染层在 client 内用 DOM 扫描（`Range` + CSS Custom Highlight），预算 16ms；全局层由 host 半新增一条 POST 路由，转调宿主 `sessionQuery.filterEvents`（返回带 `seq` 的语义文档），client 侧 180ms 停顿 + `AbortController` 防抖调用；其他会话复用 client 已有的 `sessions.search`。命中按 seq 与当前已加载窗口比对，窗口内的直接跳、窗口外显示片段并给"加载附近历史"。

**Tech Stack:** Node 22 ESM、`node --test`、React 18（client 半经 `window.__ModuleLoader__` 加载，单文件，无打包步骤）、host 半走 `connection.fetch.register`、样式用 `var(--dsw-*)` 主题变量。

---

## 全局约定

- 工作目录：`/Users/xuxueliang/work/xxl/dsh-quick-find`（当前在 `master`）。开始前先建 worktree：
  `git worktree add ../dsh-quick-find-0.2.0 -b feat/universal-search`，所有任务在该 worktree 内完成。
- 每个任务结束都 commit，信息用 `feat:`/`test:`/`docs:` 前缀。
- 测试统一 `node --test "test/*.test.mjs"`（Node 22 内置，不引第三方断言库）。注意 Node v22.22.1 不接受目录参数，写成 `node --test test/` 会报 `Cannot find module`。
- 不新增运行时依赖；`package.json` 的 `dependencies` 保持为空对象。

## 文件结构

| 文件 | 职责 |
| --- | --- |
| `client.js` | 唯一 client 入口。DOM 快搜 + 查找条 UI + 全局层调用 + 纯函数（导出到 `__test` 供单测） |
| `index.js` | host 半。注册 `/api/dsh-quick-find/events` 路由，转调 `sessionQuery.filterEvents` |
| `test/load-client.mjs` | 用 stub 装载 `client.js`，取出 `__test` 里的纯函数 |
| `test/match.test.mjs` | 字面量/整词/正则匹配 |
| `test/plan.test.mjs` | 命中按加载窗口分区 |
| `test/host.test.mjs` | host 路由 handler：参数校验、类型映射、截断 |
| `docs/notes/spike-2026-12-15.md` | Task 1 的实测结论（V1 定位能力、V3 sessionId 来源） |

纯函数之所以放在 `client.js` 内部而不是 `lib/`：client 半由 `window.__ModuleLoader__` 单文件加载，不支持相对 import，拆文件会导致线上加载失败。

---

### Task 1: 实测 V1/V3，落结论

先确认两个未知量，否则后面的"事件级定位"会踩空。

**Files:**
- Create: `docs/notes/spike-2026-12-15.md`

- [ ] **Step 1: 查 `filterEvents` 的入参过滤器，确认能否拿到 `seq`**

Run:
```bash
cd /tmp/asar3 && grep -rn "filterEvents" --include=*.js dsh/node_modules/@deepseek-ai/dsh-client-*  2>/dev/null | head -5
grep -rn "kind: *[\"']surface[\"']\|surface.*current\|shadowed" dsh/sessionQuery*.js 2>/dev/null | head
```
Expected: 至少命中一处，能看到 `{ kind: 'text' }`、`{ kind: 'type' }`、`{ kind: 'surface' }` 三种过滤器；若找不到，改跑
`grep -rln "filterEvents" /tmp/asar3 --include=*.js | head`，再对命中的文件 `sed -n '1,40p'`。

记录到笔记：过滤器种类、返回文档字段（应为 `{ seq, type, surface, text, time }`）。

- [ ] **Step 2: 查"按 seq 跳转"是否存在**

Run:
```bash
cd /tmp/asar3 && grep -rn "atSeq\|revealSeq\|scrollToSeq\|loadThrough" --include=*.js . 2>/dev/null | grep -v "\.map$" | head -20
```
Expected: 打印若干命中。判定标准写进笔记：
- 若存在 `loadThrough(sessionId, seq)` 或等价的"加载到某 seq"，V1 = 可精确加载 → Task 8 用它。
- 若只有 `retain(...)`/`fork({ atSeq })`，V1 = 只能切窗口 → Task 8 降级为"提示命中在未加载区域，给按钮打开该 seq 处的窗口"。
- 若都没有，V1 = 不可定位 → Task 8 只显示片段，不给跳转按钮。

- [ ] **Step 3: 查当前 sessionId 的来源**

Run:
```bash
cd /tmp/asar3 && grep -rn "data-session-id\|data-session\b" --include=*.js renderer 2>/dev/null | head -5
grep -rn "currentSession" --include=*.js dsh/node_modules/@deepseek-ai/dsh-client-ui-conversation/lib/*.js 2>/dev/null | head -5
```
Expected: 二选一写进笔记 —— (a) DOM 上有会话标识属性（给出属性名）；(b) 需从 `ctx.get('sessions')` 取（给出方法名与返回字段）。

- [ ] **Step 4: 写结论文件**

`docs/notes/spike-2026-12-15.md` 内容模板（把 `<...>` 换成实测值，不许留空）：
```markdown
# spike 2026-12-15

## filterEvents
- 签名：`sessionQuery.filterEvents(sessionId, filters)`
- 过滤器：`text` / `type` / `surface`
- 返回：`{ seq, type, surface, text, time }[]`
- 结论：<能否只取 user/assistant、能否纳入工具输出>

## V1 按 seq 定位
- 可用入口：<函数名或"无">
- 判定：<精确加载 / 切窗口 / 不可定位>

## V3 sessionId
- 来源：<DOM 属性名 或 sessions 服务方法名>
```

- [ ] **Step 5: 提交**

```bash
git add docs/notes/spike-2026-12-15.md
git commit -m "docs: 0.2.0 前置实测（filterEvents / seq 定位 / sessionId 来源）"
```

---

### Task 2: 测试装载器 + 字面量匹配

**Files:**
- Create: `test/load-client.mjs`
- Create: `test/match.test.mjs`
- Modify: `client.js`（新增常量与 `compileMatcher`，并在返回值上暴露 `__test`）

- [ ] **Step 1: 写装载器**

`test/load-client.mjs`：
```js
/** 加载 client.js 并取出 __test 里的纯函数。 */
export async function loadClient() {
  let registered = null
  globalThis.window = {
    __ModuleLoader__: { load: (entry) => { registered = entry } },
    setTimeout,
    clearTimeout,
    requestAnimationFrame: (fn) => setTimeout(fn, 0),
    cancelAnimationFrame: (id) => clearTimeout(id),
  }
  const React = {
    createElement: (type) => ({ type }),
    useState: (value) => [value, () => {}],
    useRef: (value) => ({ current: value }),
    useEffect: () => {},
    useCallback: (fn) => fn,
    useMemo: (fn) => fn(),
  }
  const url = new URL('../client.js', import.meta.url).href
  await import(url)
  const mod = registered.factory((name) => {
    if (name === 'react') return React
    if (name === 'react-dom') return { createPortal: (node) => node }
    throw new Error('unexpected require: ' + name)
  })
  return mod.__test
}
```

- [ ] **Step 2: 写失败测试**

`test/match.test.mjs`：
```js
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
```

- [ ] **Step 3: 跑测试确认失败**

Run: `node --test test/match.test.mjs`
Expected: FAIL，`TypeError: Cannot read properties of undefined (reading 'compileMatcher')`

- [ ] **Step 4: 在 `client.js` 里实现**

在 `const SEARCH_DELAY_MS = 90;`（`client.js:21`）下面新增：
```js
    const DEBOUNCE_GLOBAL_MS = 180;
    const ROUTE = '/api/dsh-quick-find/events';
    const PREF_KEY = 'dsh-quick-find.prefs';
    const WORD_CHAR = /[\p{L}\p{N}_]/u;
```

在 `collectMatches`（`client.js:190`）之前新增：
```js
    /**
     * 逐 UTF-16 单元小写化，保证下标与原文一一对应。
     * @param text - 原文。
     * @returns 等长的小写副本。
     */
    function foldCase(text) {
      let out = '';
      for (let index = 0; index < text.length; index += 1) {
        const char = text[index];
        const lower = char.toLowerCase();
        out += lower.length === 1 ? lower : char;
      }
      return out;
    }

    /**
     * 编译查询串。
     * @param query - 用户输入。
     * @param options - `{ wholeWord, regex }`。
     * @returns `{ kind, error?, find(text, limit?) }`，`find` 返回 `[start, end][]`。
     */
    function compileMatcher(query, options) {
      const wholeWord = options.wholeWord === true;
      const trimmed = query.trim();
      if (trimmed === '') return { kind: 'idle', find: () => [] };
      if (options.regex === true) {
        let pattern;
        try {
          pattern = new RegExp(trimmed, 'giu');
        } catch (error) {
          return { kind: 'error', error: String(error.message ?? error), find: () => [] };
        }
        return {
          kind: 'regex',
          find(text, limit = MAX_MATCHES) {
            const hits = [];
            pattern.lastIndex = 0;
            let match = pattern.exec(text);
            while (match !== null && hits.length < limit) {
              const length = match[0].length;
              if (length === 0) {
                pattern.lastIndex += 1;
              } else {
                hits.push([match.index, match.index + length]);
              }
              match = pattern.exec(text);
            }
            return hits;
          },
        };
      }
      const needle = foldCase(trimmed);
      return {
        kind: 'literal',
        find(text, limit = MAX_MATCHES) {
          const hits = [];
          const haystack = foldCase(text);
          let from = 0;
          while (hits.length < limit) {
            const at = haystack.indexOf(needle, from);
            if (at < 0) break;
            const end = at + needle.length;
            const leftOk = !wholeWord || at === 0 || !WORD_CHAR.test(text[at - 1]);
            const rightOk = !wholeWord || end >= text.length || !WORD_CHAR.test(text[end]);
            if (leftOk && rightOk) hits.push([at, end]);
            from = at + Math.max(needle.length, 1);
          }
          return hits;
        },
      };
    }
```

把 `return { inject: ['slots'], apply };` 改为：
```js
    return {
      inject: ['slots'],
      apply,
      __test: { compileMatcher, foldCase },
    };
```

- [ ] **Step 5: 跑测试确认为绿**

Run: `node --test test/match.test.mjs`
Expected: PASS，2 tests

- [ ] **Step 6: 提交**

```bash
git add client.js test/load-client.mjs test/match.test.mjs
git commit -m "feat: 可测的匹配器（字面量 + 大小写折叠）"
```

---

### Task 3: 整词开关（含中文边界）

**Files:**
- Modify: `client.js`（已有 `WORD_CHAR`，无需改实现，只补中文语义）
- Modify: `test/match.test.mjs`

- [ ] **Step 1: 写失败测试**

追加到 `test/match.test.mjs`：
```js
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
```

- [ ] **Step 2: 跑测试**

Run: `node --test test/match.test.mjs`
Expected: 3 个新测试中"本会话"那条 FAIL（当前实现会把"本会话"也当命中，因为 `会` 前是 `本`，`\p{L}` 命中 → 其实会拒绝…若已 PASS 就把该用例改成 `'我们的会话列表'` 并断言 `[[3, 5]]`，确保用例真的覆盖了相邻汉字场景）。

- [ ] **Step 3: 按需修正实现**

若 Step 2 出现 FAIL，说明 `WORD_CHAR` 对中文判断不符预期，把 `WORD_CHAR` 改为：
```js
    const WORD_CHAR = /[\p{L}\p{N}_\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF]/u;
```
然后重跑，直到全绿。

- [ ] **Step 4: 提交**

```bash
git add client.js test/match.test.mjs
git commit -m "test: 整词开关覆盖中英文边界"
```

---

### Task 4: 正则开关与失败降级

**Files:**
- Modify: `test/match.test.mjs`

- [ ] **Step 1: 写失败测试**

追加：
```js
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
```

- [ ] **Step 2: 跑测试**

Run: `node --test test/match.test.mjs`
Expected: 全 PASS（实现已在 Task 2 写好）。若"零宽"那条超时，说明 `lastIndex += 1` 分支没生效，检查 `compileMatcher` 的 regex 分支。

- [ ] **Step 3: 提交**

```bash
git add test/match.test.mjs
git commit -m "test: 正则匹配与失败降级"
```

---

### Task 5: 按加载窗口分区命中

全局命中带 `seq`，已渲染内容对应一个窗口 `[from, to]`；窗口内的能立刻跳，窗口外的只能给片段。

**Files:**
- Modify: `client.js`（新增 `splitByWindow`，挂到 `__test`）
- Create: `test/plan.test.mjs`

- [ ] **Step 1: 写失败测试**

`test/plan.test.mjs`：
```js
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
```

- [ ] **Step 2: 跑测试确认失败**

Run: `node --test test/plan.test.mjs`
Expected: FAIL，`splitByWindow is not a function`

- [ ] **Step 3: 实现**

在 `compileMatcher` 之后新增：
```js
    /**
     * 按已加载窗口把命中分三段。
     * @param hits - `{ seq }[]`。
     * @param from - 窗口首个 seq，未知传 null。
     * @param to - 窗口末个 seq，未知传 null。
     * @returns `{ inside, before, after, unknown }`。
     */
    function splitByWindow(hits, from, to) {
      const inside = [];
      const before = [];
      const after = [];
      const unknown = [];
      const known = typeof from === 'number' && typeof to === 'number';
      for (const hit of hits) {
        if (!known || typeof hit.seq !== 'number') {
          unknown.push(hit);
        } else if (hit.seq < from) {
          before.push(hit);
        } else if (hit.seq > to) {
          after.push(hit);
        } else {
          inside.push(hit);
        }
      }
      const bySeq = (left, right) => left.seq - right.seq;
      inside.sort(bySeq);
      before.sort((left, right) => right.seq - left.seq);
      after.sort(bySeq);
      return { inside, before, after, unknown };
    }
```

`__test` 改为 `{ compileMatcher, foldCase, splitByWindow }`。

- [ ] **Step 4: 跑测试确认为绿**

Run: `node --test test/plan.test.mjs`
Expected: PASS，3 tests

- [ ] **Step 5: 提交**

```bash
git add client.js test/plan.test.mjs
git commit -m "feat: 命中按加载窗口分区"
```

---

### Task 6: host 半 —— 事件搜索路由

**Files:**
- Modify: `index.js`（当前是空的 `apply`）
- Create: `test/host.test.mjs`

- [ ] **Step 1: 写失败测试**

`test/host.test.mjs`：
```js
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
```

- [ ] **Step 2: 跑测试确认失败**

Run: `node --test test/host.test.mjs`
Expected: FAIL，`createEventsHandler is not a function`

- [ ] **Step 3: 实现 host 半**

`index.js` 整体替换为：
```js
/**
 * dsh-quick-find — host half.
 *
 * One POST route that turns a query into event-level hits inside one session by
 * delegating the scan to the host `sessionQuery` service. No model call, no
 * index, no storage: the service already applies the literal, case-insensitive,
 * whitespace-flexible filter and returns semantic documents carrying `seq`.
 */

export const name = 'dsh-quick-find'
export const inject = ['connection']

const ROUTE = '/api/dsh-quick-find/events'
const MAX_QUERY_LENGTH = 200
const MAX_LIMIT = 200
const SNIPPET_CHARS = 120

function json(body, status = 200) {
  return Response.json(body, { status, headers: { 'cache-control': 'no-store' } })
}

function fail(code, message, status = 400) {
  return json({ ok: false, error: { code, message } }, status)
}

/** 逐 UTF-16 单元小写化，保证下标与原文对应。 */
function foldCase(text) {
  let out = ''
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index]
    const lower = char.toLowerCase()
    out += lower.length === 1 ? lower : char
  }
  return out
}

/** 把查询串编译成和宿主过滤器同款的"空白宽松"字面量正则。 */
function compilePattern(query) {
  const escaped = query.split(/\s+/).map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
  return new RegExp(escaped.join('\\s+'), 'i')
}

/**
 * 截一段带上下文的片段，命中词尽量居中。
 * @param text - 事件文本。
 * @param pattern - 已编译的查询正则。
 * @returns 单行片段。
 */
function buildSnippet(text, pattern) {
  const source = String(text ?? '').replace(/\s+/g, ' ').trim()
  if (source.length <= SNIPPET_CHARS) return source
  const match = pattern.exec(source)
  const at = match === null ? 0 : Math.max(0, match.index - Math.floor(SNIPPET_CHARS / 3))
  const slice = source.slice(at, at + SNIPPET_CHARS)
  return (at > 0 ? '…' : '') + slice + (at + SNIPPET_CHARS < source.length ? '…' : '')
}

/** 事件类型 → 展示分组。 */
function roleOf(type) {
  if (type === 'user/message') return 'user'
  if (type === 'assistant/message') return 'assistant'
  return 'tool'
}

/**
 * 建立路由 handler。
 * @param getSessionQuery - 返回 `sessionQuery` 服务的取值函数。
 * @returns `(request) => Promise<Response>`。
 */
export function createEventsHandler(getSessionQuery) {
  return async function handleEvents(request) {
    let body
    try {
      body = await request.json()
    } catch {
      return fail('dsh-quick-find/bad-request', 'body is not JSON')
    }
    const sessionId = typeof body?.sessionId === 'string' ? body.sessionId : ''
    if (sessionId === '') return fail('dsh-quick-find/bad-request', 'missing sessionId')
    const query = typeof body?.query === 'string' ? body.query.trim() : ''
    if (query === '' || query.length > MAX_QUERY_LENGTH) {
      return fail('dsh-quick-find/bad-request', 'query must be 1-' + MAX_QUERY_LENGTH + ' characters')
    }
    const includeTools = body?.includeTools === true
    const requested = Number(body?.limit)
    const limit = Number.isFinite(requested) ? Math.max(1, Math.min(MAX_LIMIT, Math.floor(requested))) : 50

    const sessionQuery = getSessionQuery()
    if (sessionQuery === undefined || sessionQuery === null || typeof sessionQuery.filterEvents !== 'function') {
      return fail('dsh-quick-find/unavailable', 'session query service is unavailable', 501)
    }

    const startedAt = Date.now()
    const filters = [{ kind: 'text', text: query }, { kind: 'surface', values: ['current'] }]
    if (!includeTools) filters.push({ kind: 'type', values: ['user/message', 'assistant/message'] })

    let docs
    try {
      docs = await sessionQuery.filterEvents(sessionId, filters)
    } catch (error) {
      return fail('dsh-quick-find/internal', String(error?.message ?? error), 500)
    }

    const pattern = compilePattern(query)
    const items = []
    let hasMore = false
    for (const doc of Array.isArray(docs) ? docs : []) {
      if (doc === null || typeof doc !== 'object') continue
      if (typeof doc.seq !== 'number' || !Number.isFinite(doc.seq)) continue
      if (doc.surface !== undefined && doc.surface !== 'current') continue
      const text = typeof doc.text === 'string' ? doc.text : ''
      if (text.trim() === '') continue
      if (!pattern.test(text)) continue
      if (!includeTools && doc.type !== 'user/message' && doc.type !== 'assistant/message') continue
      if (items.length >= limit) {
        hasMore = true
        break
      }
      items.push({ seq: doc.seq, role: roleOf(doc.type), snippet: buildSnippet(text, pattern) })
    }
    items.sort((left, right) => left.seq - right.seq)

    return json({ ok: true, items, hasMore, elapsedMs: Date.now() - startedAt })
  }
}

/**
 * 注册路由。
 * @param ctx - host 插件上下文。
 */
export function apply(ctx) {
  ctx.inject(['connection'], (scope) => {
    const connection = scope.get('connection')
    const register = connection?.fetch?.register
    if (typeof register !== 'function') return
    const handler = createEventsHandler(() => scope.get('sessionQuery'))
    scope.effect(
      () => register.call(connection.fetch, { path: ROUTE, methods: ['POST'], requestBody: 'buffered', fetch: handler }),
      'dsh-quick-find: events route',
    )
  })
}
```

- [ ] **Step 4: 跑测试确认为绿**

Run: `node --test test/host.test.mjs`
Expected: PASS，4 tests

- [ ] **Step 5: 提交**

```bash
git add index.js test/host.test.mjs
git commit -m "feat(host): 事件搜索路由（转调 sessionQuery.filterEvents）"
```

---

### Task 7: client 半 —— 双速查找条

把查找条从"单一已渲染层"改成"已渲染层 + 全局事件层"，含开关、防抖、取消、降级。

**Files:**
- Modify: `client.js`（`DICTS`、`CSS_TEXT`、`FindBar` 整体替换、`apply` 注入 ctx 传递）

- [ ] **Step 1: 补文案**

`DICTS.zh`（`client.js:24-35`）内追加：
```js
        'group-loaded': '当前界面',
        'group-events': '本会话历史',
        'group-other': '其他会话',
        'prefs': '搜索选项',
        'whole': '整词',
        'regex': '正则',
        'include-tools': '含工具输出',
        'auto-global': '自动搜历史',
        'global-loading': '正在搜历史…',
        'global-failed': '历史搜索不可用',
        'global-empty': '历史上没有匹配',
        'global-truncated': '仅显示前 {count} 条',
        'bad-regex': '正则写错了，已停止搜索',
        'go-load': '加载到 {seq} 附近',
        'other-session': '其他会话',
```
`DICTS.en` 同理追加对应英文（`'Current view'` / `'Session history'` / `'Other sessions'` / `'Search options'` / `'Whole word'` / `'Regex'` / `'Include tool output'` / `'Auto history'` / `'Searching history…'` / `'History search unavailable'` / `'No history match'` / `'Showing first {count}'` / `'Bad regex, search stopped'` / `'Load near {seq}'` / `'Other session'`）。

- [ ] **Step 2: 补样式**

在 `CSS_TEXT` 末尾（`client.js:151` 之后、反引号之前）追加：
```css
.dsh-find-bar-wrap { display: flex; flex-direction: column; gap: 6px; max-height: 60vh; }
.dsh-find-list { overflow: auto; max-height: 40vh; border-top: 1px solid var(--dsw-alias-border-l2, rgba(0,0,0,.08)); padding-top: 4px; }
.dsh-find-group { padding: 6px 6px 2px; font-size: 11px; color: var(--dsw-alias-label-tertiary, #8c8c8c); }
.dsh-find-row { display: flex; gap: 8px; align-items: baseline; width: 100%; padding: 4px 6px; border: 0; border-radius: var(--dsw-radius-xs, 6px); background: transparent; color: inherit; font: inherit; text-align: left; cursor: pointer; }
.dsh-find-row:hover { background: var(--dsw-alias-interactive-bg-hover, rgba(0,0,0,.06)); }
.dsh-find-row[data-active='true'] { background: var(--dsw-alias-interactive-bg-hover, rgba(0,0,0,.1)); }
.dsh-find-seq { flex: 0 0 auto; font-size: 11px; color: var(--dsw-alias-label-tertiary, #8c8c8c); font-variant-numeric: tabular-nums; }
.dsh-find-snippet { flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dsh-find-toggles { display: flex; gap: 4px; padding: 0 2px; }
.dsh-find-toggle { border: 1px solid var(--dsw-alias-border-l2, rgba(0,0,0,.12)); border-radius: 999px; background: transparent; color: var(--dsw-alias-label-secondary, #616161); font-size: 11px; line-height: 16px; padding: 1px 7px; cursor: pointer; }
.dsh-find-toggle[data-on='true'] { background: var(--dsw-alias-brand-primary, #4a7dff); border-color: transparent; color: #fff; }
```

- [ ] **Step 3: 加偏好读写与全局搜索 hook**

在 `FindBar`（`client.js:321`）之前新增：
```js
    /**
     * 读偏好，损坏时回默认。
     * @returns `{ wholeWord, regex, includeTools, autoGlobal }`。
     */
    function loadPrefs() {
      const fallback = { wholeWord: false, regex: false, includeTools: false, autoGlobal: true };
      try {
        const raw = window.localStorage.getItem(PREF_KEY);
        if (raw === null) return fallback;
        const parsed = JSON.parse(raw);
        return {
          wholeWord: parsed.wholeWord === true,
          regex: parsed.regex === true,
          includeTools: parsed.includeTools === true,
          autoGlobal: parsed.autoGlobal !== false,
        };
      } catch (error) {
        return fallback;
      }
    }

    function savePrefs(prefs) {
      try {
        window.localStorage.setItem(PREF_KEY, JSON.stringify(prefs));
      } catch (error) {
        /* 隐私模式下写不进去不影响搜索 */
      }
    }

    /**
     * 全局事件搜索：停顿 180ms 后发一次请求，输入变化即中止上一个。
     * @param options - `{ sessionId, query, includeTools, enabled, manualTick }`。
     * @returns `{ status, hits, hasMore, elapsedMs, message }`。
     */
    function useEventSearch(options) {
      const { sessionId, query, includeTools, enabled, manualTick } = options;
      const [state, setState] = React.useState({ status: 'idle', hits: [], hasMore: false, elapsedMs: 0 });
      React.useEffect(() => {
        if (!enabled || sessionId === null || query.trim().length < 2) {
          setState({ status: 'idle', hits: [], hasMore: false, elapsedMs: 0 });
          return undefined;
        }
        const controller = new AbortController();
        setState((current) => ({ status: 'loading', hits: current.hits, hasMore: false, elapsedMs: 0 }));
        const timer = window.setTimeout(() => {
          fetch(ROUTE, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ sessionId, query, includeTools }),
            signal: controller.signal,
          })
            .then((response) => {
              if (!response.ok) throw new Error('HTTP ' + response.status);
              return response.json();
            })
            .then((payload) => {
              if (controller.signal.aborted) return;
              setState({
                status: 'ready',
                hits: Array.isArray(payload.items) ? payload.items : [],
                hasMore: payload.hasMore === true,
                elapsedMs: typeof payload.elapsedMs === 'number' ? payload.elapsedMs : 0,
              });
            })
            .catch((error) => {
              if (controller.signal.aborted) return;
              setState({ status: 'failed', hits: [], hasMore: false, elapsedMs: 0, message: String(error?.message ?? error) });
            });
        }, DEBOUNCE_GLOBAL_MS);
        return () => {
          window.clearTimeout(timer);
          controller.abort();
        };
      }, [sessionId, query, includeTools, enabled, manualTick]);
      return state;
    }
```

- [ ] **Step 4: 替换 FindBar**

用下面的组件整体替换 `client.js:321-521`（从 `function FindBar(props) {` 到 `FindBar` 的结尾 `}`）：
```js
    function FindBar(props) {
      const t = props.t;
      const sessionId = props.sessionId;
      const [open, setOpen] = React.useState(false);
      const [query, setQuery] = React.useState('');
      const [prefs, setPrefs] = React.useState(loadPrefs);
      const [local, setLocal] = React.useState({ status: 'idle', total: 0, truncated: false });
      const [index, setIndex] = React.useState(0);
      const [geometry, setGeometry] = React.useState(null);
      const [activeSeq, setActiveSeq] = React.useState(null);
      const [manualTick, setManualTick] = React.useState(0);

      const rangesRef = React.useRef([]);
      const indexRef = React.useRef(0);
      const inputRef = React.useRef(null);

      indexRef.current = index;

      React.useEffect(() => {
        const listener = () => setOpen(true);
        openListeners.add(listener);
        const pending = window.sessionStorage.getItem('dsh-quick-find.pending');
        if (pending !== null && pending !== '') {
          window.sessionStorage.removeItem('dsh-quick-find.pending');
          setQuery(pending);
          setOpen(true);
        }
        return () => openListeners.delete(listener);
      }, []);

      const close = React.useCallback(() => {
        setOpen(false);
        clearHighlights();
        rangesRef.current = [];
        setLocal({ status: 'idle', total: 0, truncated: false });
        setIndex(0);
      }, []);

      React.useEffect(() => {
        if (!open) return undefined;
        setGeometry(barGeometry());
        const frame = window.requestAnimationFrame(() => {
          const input = inputRef.current;
          if (input !== null) {
            input.focus({ preventScroll: true });
            input.select();
          }
        });
        return () => window.cancelAnimationFrame(frame);
      }, [open]);

      React.useEffect(() => {
        if (!open) return undefined;
        const reposition = () => setGeometry(barGeometry());
        window.addEventListener('resize', reposition);
        window.addEventListener('scroll', reposition, true);
        return () => {
          window.removeEventListener('resize', reposition);
          window.removeEventListener('scroll', reposition, true);
        };
      }, [open]);

      React.useEffect(() => {
        if (!open) return undefined;
        let cancelled = false;
        const timer = window.setTimeout(() => {
          if (cancelled) return;
          const matcher = compileMatcher(query, { wholeWord: prefs.wholeWord, regex: prefs.regex });
          const root = conversationScroller();
          if (root === null) {
            rangesRef.current = [];
            setLocal({ status: 'no-session', total: 0, truncated: false });
            clearHighlights();
            return;
          }
          if (matcher.kind === 'idle') {
            rangesRef.current = [];
            setLocal({ status: 'idle', total: 0, truncated: false });
            clearHighlights();
            return;
          }
          if (matcher.kind === 'error') {
            rangesRef.current = [];
            setLocal({ status: 'bad-regex', total: 0, truncated: false });
            clearHighlights();
            return;
          }
          const ranges = [];
          let truncated = false;
          const nodes = collectTextNodes(root);
          for (const node of nodes) {
            const value = node.nodeValue;
            if (value === null) continue;
            const hits = matcher.find(value);
            if (hits.length === 0) continue;
            if (!isReachable(node)) continue;
            for (const [start, end] of hits) {
              if (ranges.length >= MAX_MATCHES) {
                truncated = true;
                break;
              }
              const range = document.createRange();
              range.setStart(node, start);
              range.setEnd(node, end);
              ranges.push(range);
            }
            if (truncated) break;
          }
          rangesRef.current = ranges;
          setLocal({ status: ranges.length === 0 ? (nodes.length === 0 ? 'empty' : 'none') : 'matches', total: ranges.length, truncated });
          setIndex(0);
          paintHighlights(ranges, 0);
          if (ranges.length > 0) revealRange(ranges[0]);
        }, SEARCH_DELAY_MS);
        return () => {
          cancelled = true;
          window.clearTimeout(timer);
        };
      }, [open, query, prefs.wholeWord, prefs.regex]);

      const events = useEventSearch({
        sessionId,
        query,
        includeTools: prefs.includeTools,
        enabled: open && prefs.autoGlobal,
        manualTick,
      });

      const refresh = React.useCallback((next) => {
        setPrefs(next);
        savePrefs(next);
      }, []);

      const move = React.useCallback((delta) => {
        const ranges = rangesRef.current;
        if (ranges.length === 0) return;
        const next = (indexRef.current + delta + ranges.length) % ranges.length;
        setIndex(next);
        paintHighlights(ranges, next);
        revealRange(ranges[next]);
      }, []);

      React.useEffect(() => {
        if (!open) return undefined;
        const onKeyDown = (event) => {
          if (event.key === 'Escape' && !event.defaultPrevented) {
            event.preventDefault();
            event.stopPropagation();
            close();
          }
        };
        document.addEventListener('keydown', onKeyDown, true);
        return () => document.removeEventListener('keydown', onKeyDown, true);
      }, [open, close]);

      if (!open) return null;

      const onInputKeyDown = (event) => {
        if (event.key === 'Escape') {
          event.preventDefault();
          close();
          return;
        }
        if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
          event.preventDefault();
          setManualTick((tick) => tick + 1);
          return;
        }
        if (event.key === 'Enter') {
          event.preventDefault();
          move(event.shiftKey ? -1 : 1);
          return;
        }
        if (event.key === 'ArrowDown') {
          event.preventDefault();
          move(1);
          return;
        }
        if (event.key === 'ArrowUp') {
          event.preventDefault();
          move(-1);
          return;
        }
        event.stopPropagation();
      };

      const openSeq = (seq) => {
        setActiveSeq(seq);
        if (typeof props.onLocate === 'function') props.onLocate(seq);
      };

      const shown = local.total === 0 ? '' : t('position', { index: index + 1, total: local.total });
      const hint =
        local.status === 'no-session'
          ? t('no-session')
          : local.status === 'empty'
            ? t('empty')
            : local.status === 'none'
              ? t('none')
              : local.status === 'bad-regex'
                ? t('bad-regex')
                : local.truncated
                  ? t('partial')
                  : null;

      const style = {
        top: (geometry === null ? 64 : geometry.top) + 'px',
        right: (geometry === null ? 16 : geometry.right) + 'px',
        width: (geometry === null ? 420 : Math.max(360, geometry.width)) + 'px',
      };

      const toggle = (key, label) =>
        h(
          'button',
          {
            type: 'button',
            className: 'dsh-find-toggle',
            'data-on': String(prefs[key] === true),
            onClick: () => refresh({ ...prefs, [key]: prefs[key] !== true }),
          },
          label,
        );

      const rowsForEvents = () => {
        if (events.status === 'loading' && events.hits.length === 0) {
          return [h('div', { className: 'dsh-find-group', key: 'loading' }, t('global-loading'))];
        }
        if (events.status === 'failed') {
          return [h('div', { className: 'dsh-find-group', key: 'failed' }, t('global-failed') + ' · ' + (events.message ?? ''))];
        }
        if (events.status === 'ready' && events.hits.length === 0) {
          return [h('div', { className: 'dsh-find-group', key: 'empty' }, t('global-empty'))];
        }
        const rows = events.hits.map((hit) =>
          h(
            'button',
            {
              type: 'button',
              key: 'seq-' + hit.seq,
              className: 'dsh-find-row',
              'data-active': String(activeSeq === hit.seq),
              title: hit.role + ' · #' + hit.seq,
              onClick: () => openSeq(hit.seq),
            },
            h('span', { className: 'dsh-find-seq' }, '#' + hit.seq),
            h('span', { className: 'dsh-find-snippet' }, hit.snippet),
          ),
        );
        if (events.hasMore) {
          rows.push(h('div', { className: 'dsh-find-group', key: 'more' }, t('global-truncated', { count: events.hits.length })));
        }
        return rows;
      };

      const bar = h(
        'div',
        {
          className: 'dsh-find-root dsh-find-bar-wrap',
          role: 'search',
          'aria-label': t('trigger'),
          style,
          onPointerDown: (event) => event.stopPropagation(),
        },
        h(
          'div',
          { style: { display: 'flex', alignItems: 'center', gap: '2px' } },
          h('span', { 'aria-hidden': 'true', style: { display: 'grid', placeItems: 'center', color: 'var(--dsw-alias-label-tertiary)' } }, IconSearch),
          h('input', {
            ref: inputRef,
            className: 'dsh-find-input',
            type: 'text',
            value: query,
            placeholder: t('placeholder'),
            spellCheck: false,
            autoComplete: 'off',
            'aria-label': t('trigger'),
            onChange: (event) => setQuery(event.target.value),
            onKeyDown: onInputKeyDown,
          }),
          h('span', { className: 'dsh-find-count' }, shown),
          h('button', { type: 'button', className: 'dsh-find-button', title: t('previous'), 'aria-label': t('previous'), disabled: local.total === 0, onClick: () => move(-1) }, IconArrow('up')),
          h('button', { type: 'button', className: 'dsh-find-button', title: t('next'), 'aria-label': t('next'), disabled: local.total === 0, onClick: () => move(1) }, IconArrow('down')),
          h('button', { type: 'button', className: 'dsh-find-button', title: t('close'), 'aria-label': t('close'), onClick: close }, IconClose),
        ),
        h(
          'div',
          { className: 'dsh-find-toggles', role: 'group', 'aria-label': t('prefs') },
          toggle('wholeWord', t('whole')),
          toggle('regex', t('regex')),
          toggle('includeTools', t('include-tools')),
          toggle('autoGlobal', t('auto-global')),
        ),
        h('div', { className: 'dsh-find-list', role: 'list' },
          h('div', { className: 'dsh-find-group' }, t('group-loaded') + ' · ' + String(local.total)),
          rowsForEvents(),
        ),
        hint === null ? null : h('div', { className: 'dsh-find-hint' }, hint),
      );

      return createPortal(bar, document.body);
    }
```

- [ ] **Step 5: 让 `apply` 把 sessionId 与定位回调传给 FindBar**

按 Task 1 的 V3 结论二选一：

若走 DOM（在 `apply` 内、`ctx.slots.inject('shell.overlay', …)` 之前新增）：
```js
      const readSessionId = () => {
        const scroller = conversationScroller();
        const holder = scroller === null ? null : scroller.closest('[data-session-id]');
        const value = holder === null ? null : holder.getAttribute('data-session-id');
        return value === null || value === '' ? null : value;
      };
```
若走服务：`const readSessionId = () => ctx.get('sessions')?.currentId?.() ?? null;`（方法名以 Task 1 笔记为准）。

定位回调（V1 = 精确加载时）：
```js
      const onLocate = (seq) => {
        const sessions = typeof ctx.get === 'function' ? ctx.get('sessions') : undefined;
        if (sessions === undefined || sessions === null || typeof sessions.loadThrough !== 'function') return;
        try {
          sessions.loadThrough(readSessionId(), seq);
        } catch (error) {
          /* 定位失败不影响其他命中 */
        }
      };
```
V1 = 切窗口 / 不可定位时，`onLocate` 改为只 `console.info('dsh-quick-find: hit at seq', seq)`，并在 `rowsForEvents` 里去掉 `onClick`（把 `onClick: () => openSeq(hit.seq)` 换成 `onClick: undefined`），`title` 保留。

然后把两处槽位注册改为：
```js
      ctx.slots.inject('shell.overlay', () =>
        ctx.slots.register({ name: 'shell.overlay', id: 'session-find', order: 200 }, () =>
          h(FindBar, { t, sessionId: readSessionId(), onLocate }),
        ),
      );
```

- [ ] **Step 6: 语法与单测回归**

Run:
```bash
node --check client.js && node --test test/
```
Expected: `node --check` 无输出；测试全 PASS（match 6 + plan 3 + host 4）

- [ ] **Step 7: 装进 profile 手工验证**

Run（在本会话内调用工具，不要用 shell）：
```
plugin_manager({ action: "install_bundle", target: "/Users/xuxueliang/work/xxl/dsh-quick-find" })
```
手工验收（写进 PR 描述）：
1. 打开任一长会话，⌘F 输入 3 个字符 → 计数立刻变化，无卡顿。
2. 等 200ms 左右，下方出现 `#seq + 片段` 列表。
3. 点列表项：V1 精确加载时页面滚到该事件并高亮；否则无动作但有 title。
4. 关"自动搜历史"→ 列表不再自动刷新；⌘Enter 能立刻触发一次。
5. 打开"正则"，输入 `[` → 提示正则错误且不崩。
6. 断网/停 host 半 → 列表显"历史搜索不可用"，已渲染层仍可用。

- [ ] **Step 8: 提交**

```bash
git add client.js
git commit -m "feat(client): 双速查找条（已渲染 + 历史事件）"
```

---

### Task 8: 逐步加载与跨会话跳转

**Files:**
- Modify: `client.js`（`rowsForEvents` 的窗口外分支、`sessionStorage` 写入）

- [ ] **Step 1: 记下当前窗口**

在 `useEventSearch` 之前新增：
```js
    /**
     * 读当前已加载窗口的 seq 区间。
     * @returns `{ from, to }`，读不到时 `{ from: null, to: null }`。
     */
    function loadedWindow() {
      const scroller = conversationScroller();
      if (scroller === null) return { from: null, to: null };
      const from = Number(scroller.getAttribute('data-seq-from'));
      const to = Number(scroller.getAttribute('data-seq-to'));
      if (!Number.isFinite(from) || !Number.isFinite(to)) return { from: null, to: null };
      return { from, to };
    }
```
（属性名以 Task 1 实测为准；实测没有这些属性时，本步改为在笔记里写明"窗口不可知"，`splitByWindow` 全走 `unknown` 分支，UI 不给"加载附近"，只给片段。）

- [ ] **Step 2: 窗口外命中显示"加载附近"**

把 `rowsForEvents` 里 `const rows = events.hits.map(...)` 之前的准备改成：
```js
        const window = loadedWindow();
        const { inside, before, after, unknown } = splitByWindow(events.hits, window.from, window.to);
        const ordered = [...inside, ...after, ...before, ...unknown];
        const rows = ordered.map((hit) => {
          const far = inside.includes(hit) === false;
          return h(
            'button',
            {
              type: 'button',
              key: 'seq-' + hit.seq,
              className: 'dsh-find-row',
              'data-active': String(activeSeq === hit.seq),
              title: hit.role + ' · #' + hit.seq + (far ? '' : ' · ' + t('group-loaded')),
              onClick: () => openSeq(hit.seq),
            },
            h('span', { className: 'dsh-find-seq' }, '#' + hit.seq),
            h('span', { className: 'dsh-find-snippet' }, hit.snippet),
            far ? h('span', { className: 'dsh-find-seq' }, t('go-load', { seq: hit.seq })) : null,
          );
        });
```

- [ ] **Step 3: 跨会话传词**

在 `rowsForEvents` 之后新增（同一组件作用域内）：
```js
      const openOtherSession = (sessionIdValue, snippetQuery) => {
        try {
          window.sessionStorage.setItem('dsh-quick-find.pending', snippetQuery);
        } catch (error) {
          /* 写不进 storage 就不带词，不影响跳转 */
        }
        if (typeof props.onOpenSession === 'function') props.onOpenSession(sessionIdValue);
      };
```
并在 `apply` 里补：
```js
      const onOpenSession = (targetId) => {
        const sessions = typeof ctx.get === 'function' ? ctx.get('sessions') : undefined;
        if (sessions === undefined || sessions === null) return;
        if (typeof sessions.open === 'function') sessions.open(targetId);
        else if (typeof sessions.select === 'function') sessions.select(targetId);
      };
```
槽位注册再补一个参数：`h(FindBar, { t, sessionId: readSessionId(), onLocate, onOpenSession })`。

跨会话列表本身用 client 已有的 `ctx.sessions.search`，在 `FindBar` 里新增一个 effect（放在 `events` 之后）：
```js
      const [others, setOthers] = React.useState([]);
      React.useEffect(() => {
        if (!open || !prefs.autoGlobal || query.trim().length < 2) {
          setOthers([]);
          return undefined;
        }
        const sessions = typeof ctxRef.current?.get === 'function' ? ctxRef.current.get('sessions') : undefined;
        if (sessions === undefined || sessions === null || typeof sessions.search !== 'function') return undefined;
        const controller = new AbortController();
        const timer = window.setTimeout(() => {
          sessions
            .search(query, controller.signal)
            .then((result) => {
              if (controller.signal.aborted) return;
              const items = result?.value?.items ?? [];
              setOthers(items.filter((item) => item.sessionId !== sessionId));
            })
            .catch(() => {
              setOthers([]);
            });
        }, DEBOUNCE_GLOBAL_MS);
        return () => {
          window.clearTimeout(timer);
          controller.abort();
        };
      }, [open, query, prefs.autoGlobal, sessionId]);
```
其中 `ctxRef` 由 props 传入：槽位注册改成 `h(FindBar, { t, sessionId: readSessionId(), onLocate, onOpenSession, ctxRef: { current: ctx } })`。

- [ ] **Step 4: 渲染其他会话分组**

`rowsForEvents` 返回前追加：
```js
        if (others.length > 0) {
          rows.push(h('div', { className: 'dsh-find-group', key: 'other-title' }, t('group-other')));
          for (const item of others.slice(0, 10)) {
            rows.push(
              h(
                'button',
                {
                  type: 'button',
                  key: 'other-' + item.sessionId,
                  className: 'dsh-find-row',
                  title: item.sessionId,
                  onClick: () => openOtherSession(item.sessionId, query),
                },
                h('span', { className: 'dsh-find-seq' }, t('other-session')),
                h('span', { className: 'dsh-find-snippet' }, item.snippet ?? ''),
              ),
            );
          }
        }
```

- [ ] **Step 5: 语法与回归**

Run: `node --check client.js && node --test test/`
Expected: 无语法错误；测试全 PASS

- [ ] **Step 6: 手工验收**

1. 在长会话里搜一个只存在于很早历史的词 → 列表出现 `#seq`，行尾有"加载到 N 附近"。
2. 点该行 → 若 V1 可用，视图跳到对应位置；否则无跳转但不报错。
3. 搜一个只存在于别的会话的词 → "其他会话"分组出现；点击后切会话且查找条自动带词打开。

- [ ] **Step 7: 提交**

```bash
git add client.js
git commit -m "feat(client): 窗口外命中的加载提示与跨会话跳转"
```

---

### Task 9: 版本、元数据、文档

**Files:**
- Modify: `package.json`、`README.md`、`CHANGELOG.md`

- [ ] **Step 1: 版本与引擎**

`package.json`：`version` 改 `0.2.0`；新增
```json
  "engines": {
    "dsh": ">=0.3.0-rc.1 <0.4.0-0"
  },
```
`scripts.check` 改为 `node --check client.js && node --check index.js && node --test test/`。

- [ ] **Step 2: README 增补一节**

在「## 功能」之后插入：
```markdown
### 0.2.0：全能搜索（零 token）

- **双速**：先毫秒级搜界面上已渲染的内容；停 180ms 后自动补齐本会话全历史（事件级，带 `#seq`）。
- **可关**：齿轮里关掉"自动搜历史"后，只有 `⌘Enter` 才发请求。
- **其他会话**：同一列表里给出会话级命中，点击切过去并带上查询词。
- **匹配**：字面量 / 整词 / 正则三档；正则语法错误就地提示，不退化成崩溃。
- **不变**：全程不调模型、不走 agent 工具，只有一次本地 HTTP 请求。
```

- [ ] **Step 3: CHANGELOG**

`CHANGELOG.md` 顶部加：
```markdown
## 0.2.0

- 双速搜索：已渲染命中 + 全历史事件级命中（host 半转调 `sessionQuery.filterEvents`）。
- `⌘Enter` 手动全量；「自动搜历史」可关。
- 整词、正则开关；正则错误就地提示。
- 窗口外命中显示"加载到 N 附近"；其他会话命中可跳转并带词。
- 新增 `engines.dsh` 与 `node --test` 测试（13 个纯函数/接口用例）。
```

- [ ] **Step 4: 打包自检**

Run:
```bash
npm pack --dry-run 2>&1 | tail -20
```
Expected: 列出 `client.js`、`index.js`、`README.md`、`CHANGELOG.md`、`LICENSE`、`cordis.patch.yml`、`package.json`；**不应**包含 `test/`、`docs/`（`files` 白名单已限定）。

- [ ] **Step 5: 提交**

```bash
git add package.json README.md CHANGELOG.md
git commit -m "chore: 0.2.0 版本、engines 与文档"
```

---

### Task 10: 终验清单（人工）

逐条对照 spec 的 R1–R13，把结果写进 PR 描述。

- [ ] **Step 1: 跑全量测试**

Run: `npm run check`
Expected: `node --check` 两处无输出，`node --test` 13 tests 全 PASS

- [ ] **Step 2: 逐条验收**

| 编号 | 怎么验 | 期望 |
| --- | --- | --- |
| R1 | 反复开关查找条 20 次后 `CSS.highlights.size` | 回到 0 |
| R2 | DevTools Performance 记录一次输入 | 已渲染层匹配 < 16ms |
| R3 | 长会话搜生僻词 | 列表出现 `#seq` + 片段 |
| R4 | 搜只存在于其他会话的词 | 出现"其他会话"分组 |
| R5 | 点窗口外命中 | 显示"加载到 N 附近"（V1 可用时能跳） |
| R6 | 快速连打 10 个字符 | Network 面板只有 1 次请求（或前面被 cancel） |
| R7 | 关"自动搜历史" | 无请求；⌘Enter 才发 |
| R8 | 默认状态搜工具输出里的词 | 不命中；开"含工具输出"后命中 |
| R9 | 输入 `[` 开正则 | 提示错误，不抛异常 |
| R10 | 全程抓包/看 Network | 无模型请求，只有 `/api/dsh-quick-find/events` 与 `sessions.search` |
| R11 | 重装后启动 | 无 host 半报错，client 单速可用 |
| R12 | 停 host 半（改 config 后重启） | 列表显"历史搜索不可用"，其余正常 |
| R13 | ⌘Enter / 齿轮关自动 | 行为符合 |

- [ ] **Step 3: 提交验收记录**

把 Task 10 的表格结论贴进 PR 描述，然后：
```bash
git commit --allow-empty -m "docs: 0.2.0 验收记录"
```

---

## 自检记录

- **spec 覆盖**：R1/R2→Task7 验收；R3→Task6+7；R4/R9(跨会话)→Task8；R5→Task5+8；R6→Task7 hook；R7→Task7 prefs+Task8；R8→Task6 `includeTools`；R9(正则)→Task4；R10→Task10 表格；R11/R12→Task7 降级分支；R13→Task7 开关。
- **占位符**：无 TBD；所有未知量都在 Task 1 用具体命令与判定标准收口。
- **类型一致**：`compileMatcher(query, { wholeWord, regex })` 与 `find(text, limit?)` 在 Task2 定义、Task7 调用一致；`splitByWindow(hits, from, to)` 在 Task5 定义、Task8 调用一致；host `createEventsHandler(getSessionQuery)` 与 `test/host.test.mjs` 一致。
- **偏差说明**：spec 里写的 `lib/match.js` + `lib/merge.js` 被合并进 `client.js` 的 `__test`（客户端不支持相对 import），`merge` 改为按窗口分区的 `splitByWindow`；`@Remote` 装饰器方案改为 `connection.fetch.register` 路由，因为前者需要 Typert 编译器参与，手写插件拿不到。
