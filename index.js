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