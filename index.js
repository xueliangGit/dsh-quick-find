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

/** 与 client 侧 matcher 同义的"词内字符"：字母、数字、下划线。 */
const WORD_CHAR = /[\p{L}\p{N}_]/u

function json(body, status = 200) {
  return Response.json(body, { status, headers: { 'cache-control': 'no-store' } })
}

function fail(code, message, status = 400) {
  return json({ ok: false, error: { code, message } }, status)
}

/**
 * 把查询串编译成和宿主过滤器同款的"空白宽松"字面量正则。
 * @param query - 已 trim 的查询串。
 * @param caseSensitive - 是否区分大小写；false（缺省）时带 `i`，与 0.2.0 行为一致。
 * @returns 不带 `g` 的正则。
 */
function compilePattern(query, caseSensitive = false) {
  const escaped = query.split(/\s+/).map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
  return new RegExp(escaped.join('\\s+'), caseSensitive ? '' : 'i')
}

/**
 * 数一段文本里有多少处命中，并给出第一处的位置。
 *
 * 这是"第几条命中"这套定位的地基：插件界面没有 seq 锚点，没法把 DOM 行
 * 映射回事件序号，但可以保证"DOM 里的命中顺序 == seq 顺序"，于是只要知道
 * 每条事件开头之前累计了多少处命中，就能用下标直接点到那一处。
 * @param text - 事件文本。
 * @param pattern - 已编译的查询正则（不带 g）。
 * @param caseSensitive - 是否区分大小写。
 * @param wholeWord - 是否只算整词命中。
 * @returns 命中处数与第一处命中的下标（无命中时下标为 -1）。
 */
function scanOccurrences(text, pattern, caseSensitive = false, wholeWord = false) {
  const scanner = new RegExp(pattern.source, caseSensitive ? 'g' : 'gi')
  let count = 0
  let first = -1
  let match = scanner.exec(text)
  while (match !== null) {
    const start = match.index
    const end = start + match[0].length
    const ok =
      wholeWord === false ||
      ((start === 0 || !WORD_CHAR.test(text[start - 1])) && (end >= text.length || !WORD_CHAR.test(text[end])))
    if (ok) {
      if (first < 0) first = start
      count += 1
    }
    scanner.lastIndex = start + Math.max(match[0].length, 1)
    match = scanner.exec(text)
  }
  return { count, first }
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
    const wholeWord = body?.wholeWord === true
    const caseSensitive = body?.caseSensitive === true
    const requested = Number(body?.limit)
    const limit = Number.isFinite(requested) ? Math.max(1, Math.min(MAX_LIMIT, Math.floor(requested))) : 50
    // 界面传上来的"当前已加载窗口下界"。ordinal 必须按窗口起点算，否则
    // 它会是一个全会话的下标，而界面只有窗口内那几十处 range —— 下标永远越界。
    const rawFrom = Number(body?.fromSeq)
    const fromSeq = Number.isFinite(rawFrom) ? Math.max(0, Math.floor(rawFrom)) : 0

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

    const pattern = compilePattern(query, caseSensitive)
    const hits = []
    for (const doc of Array.isArray(docs) ? docs : []) {
      if (doc === null || typeof doc !== 'object') continue
      if (typeof doc.seq !== 'number' || !Number.isFinite(doc.seq)) continue
      if (doc.surface !== undefined && doc.surface !== 'current') continue
      const text = typeof doc.text === 'string' ? doc.text : ''
      if (text.trim() === '') continue
      if (!includeTools && doc.type !== 'user/message' && doc.type !== 'assistant/message') continue
      const scan = scanOccurrences(text, pattern, caseSensitive, wholeWord)
      if (scan.count === 0) continue
      hits.push({ seq: doc.seq, role: roleOf(doc.type), snippet: buildSnippet(text, pattern), occurrences: scan.count })
    }
    hits.sort((left, right) => left.seq - right.seq)
    // ordinal = 窗口内这条事件之前累计了多少处命中：界面按它直接点到"第几处"。
    let cursor = 0
    for (const hit of hits) {
      if (hit.seq < fromSeq) {
        hit.ordinal = null
        continue
      }
      hit.ordinal = cursor
      cursor += hit.occurrences
    }
    const items = hits.slice(0, limit)
    const hasMore = hits.length > limit

    return json({ ok: true, items, hasMore, total: cursor, fromSeq, elapsedMs: Date.now() - startedAt })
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
