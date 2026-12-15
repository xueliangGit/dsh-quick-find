/**
 * Session find — an in-conversation find bar.
 *
 * Cmd/Ctrl+F opens a compact bar that matches text inside the current
 * conversation, highlights every hit, and jumps between them. Matching runs
 * entirely in the page: no model call, no token cost, no round trip.
 */
window.__ModuleLoader__.load({
  id: 'dsh-quick-find',
  factory(require) {
    'use strict';

    const React = require('react');
    const { createPortal } = require('react-dom');
    const h = React.createElement;

    const SCOPES = '[data-conversation-scroll]';
    const ALL_HIGHLIGHT = 'dsh-quick-find';
    const ACTIVE_HIGHLIGHT = 'dsh-quick-find-active';
    const MAX_MATCHES = 2000;
    const SEARCH_DELAY_MS = 90;
    const DEBOUNCE_GLOBAL_MS = 180;
    const GLOBAL_TIMEOUT_MS = 5000;
    const ROUTE = '/api/dsh-quick-find/events';
    const PREF_KEY = 'dsh-quick-find.prefs';
    const WORD_CHAR = /[\p{L}\p{N}_]/u;
    const DEFAULT_PREFS = { wholeWord: false, regex: false, includeTools: false, autoGlobal: true };

    const DICTS = {
      zh: {
        placeholder: '在会话中查找…',
        trigger: '查找会话内容（⌘F）',
        close: '关闭',
        previous: '上一个（⇧Enter）',
        next: '下一个（Enter）',
        'no-session': '先打开一个会话',
        empty: '当前会话还没有可查找的内容',
        none: '没有匹配',
        partial: '只搜索界面里已加载的内容',
        position: '{index}/{total}',
        'group-loaded': '当前界面',
        prefs: '搜索选项',
        whole: '整词',
        regex: '正则',
        'include-tools': '含工具输出',
        'auto-global': '自动搜历史',
        'global-summary': '历史 · {count} 条 / {ms}ms',
        'global-loading': '正在搜历史…',
        'global-failed': '历史检索不可用',
        'global-empty': '历史上没有匹配',
        'global-truncated': '仅显示前 {count} 条',
        'global-literal-only': '历史检索仅支持字面量（关掉正则后再试）',
        'bad-regex': '正则写错了，已停止搜索',
      },
      en: {
        placeholder: 'Find in this conversation…',
        trigger: 'Find in conversation (⌘F)',
        close: 'Close',
        previous: 'Previous match (⇧Enter)',
        next: 'Next match (Enter)',
        'no-session': 'Open a conversation first',
        empty: 'Nothing to search yet',
        none: 'No matches',
        partial: 'Matches loaded content only',
        position: '{index}/{total}',
        'group-loaded': 'Current view',
        prefs: 'Search options',
        whole: 'Whole word',
        regex: 'Regex',
        'include-tools': 'Include tool output',
        'auto-global': 'Auto history',
        'global-summary': 'History · {count} / {ms}ms',
        'global-loading': 'Searching history…',
        'global-failed': 'History search unavailable',
        'global-empty': 'No history match',
        'global-truncated': 'Showing first {count}',
        'global-literal-only': 'History search is literal only (turn regex off)',
        'bad-regex': 'Bad regex, search stopped',
      },
    };

    const RUNTIMES = [
      'desktop:macos',
      'desktop:windows',
      'desktop:linux',
      'web:macos',
      'web:windows',
      'web:linux',
    ];

    const openListeners = new Set();
    function requestOpen() {
      for (const listener of openListeners) listener();
    }

    const CSS_TEXT = `
::highlight(${ALL_HIGHLIGHT}) { background-color: #ffe08a; color: #191919; }
::highlight(${ACTIVE_HIGHLIGHT}) { background-color: #ff9632; color: #191919; }
.dsh-find-root {
  position: fixed;
  z-index: 2147482000;
  pointer-events: auto;
  display: flex;
  align-items: center;
  gap: 2px;
  box-sizing: border-box;
  padding: 5px 6px;
  border: 1px solid var(--dsw-alias-border-l2, rgba(0, 0, 0, 0.12));
  border-radius: var(--dsw-radius-md, 10px);
  background: var(--dsw-alias-bg-layer-1, #fff);
  box-shadow: 0 10px 28px rgba(0, 0, 0, 0.16), 0 2px 6px rgba(0, 0, 0, 0.08);
  font-family: var(--dsw-font-family, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif);
  font-size: 13px;
  color: var(--dsw-alias-label-primary, #1f1f1f);
}
.dsh-find-root:focus-within {
  outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, #4a7dff);
  outline-offset: 1px;
}
.dsh-find-input {
  flex: 1 1 auto;
  min-width: 0;
  border: 0;
  outline: 0;
  padding: 3px 4px;
  background: transparent;
  color: inherit;
  font: inherit;
}
.dsh-find-input::placeholder { color: var(--dsw-alias-label-tertiary, #9a9a9a); }
.dsh-find-count {
  flex: 0 0 auto;
  min-width: 46px;
  padding: 0 2px;
  text-align: right;
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  color: var(--dsw-alias-label-tertiary, #8c8c8c);
  white-space: nowrap;
}
.dsh-find-button {
  flex: 0 0 auto;
  display: grid;
  place-items: center;
  width: 24px;
  height: 24px;
  padding: 0;
  border: 0;
  border-radius: var(--dsw-radius-xs, 6px);
  background: transparent;
  color: var(--dsw-alias-label-secondary, #616161);
  cursor: pointer;
}
.dsh-find-button:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover, rgba(0, 0, 0, 0.06)); }
.dsh-find-button:disabled { opacity: 0.4; cursor: default; }
.dsh-find-button:focus-visible { outline: 2px solid var(--dsw-focus-ring-color, #4a7dff); outline-offset: 0; }
.dsh-find-hint {
  position: absolute;
  left: 8px;
  top: calc(100% + 6px);
  padding: 2px 6px;
  border-radius: var(--dsw-radius-xs, 6px);
  background: var(--dsw-alias-bg-layer-1, #fff);
  color: var(--dsw-alias-label-tertiary, #8c8c8c);
  font-size: 11px;
  line-height: 16px;
  white-space: nowrap;
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.1);
}
.dsh-find-trigger {
  display: grid;
  place-items: center;
  width: 28px;
  height: 28px;
  padding: 0;
  border: 0;
  border-radius: var(--dsw-radius-sm, 8px);
  background: transparent;
  color: var(--dsw-alias-label-secondary, #616161);
  cursor: pointer;
}
.dsh-find-trigger:hover { background: var(--dsw-alias-interactive-bg-hover, rgba(0, 0, 0, 0.06)); }
.dsh-find-trigger:focus-visible { outline: 2px solid var(--dsw-focus-ring-color, #4a7dff); outline-offset: 1px; }
.dsh-find-bar-wrap { display: flex; flex-direction: column; align-items: stretch; gap: 6px; max-height: 60vh; overflow: hidden; }
.dsh-find-list { overflow: auto; max-height: 40vh; border-top: 1px solid var(--dsw-alias-border-l2, rgba(0,0,0,.08)); padding-top: 4px; }
.dsh-find-group { padding: 6px 6px 2px; font-size: 11px; color: var(--dsw-alias-label-tertiary, #8c8c8c); }
.dsh-find-row { display: flex; gap: 8px; align-items: baseline; width: 100%; padding: 4px 6px; border: 0; border-radius: var(--dsw-radius-xs, 6px); background: transparent; color: inherit; font: inherit; text-align: left; cursor: pointer; }
.dsh-find-row:hover { background: var(--dsw-alias-interactive-bg-hover, rgba(0,0,0,.06)); }
.dsh-find-row[data-active='true'] { background: var(--dsw-alias-interactive-bg-hover, rgba(0,0,0,.1)); }
.dsh-find-seq { flex: 0 0 auto; font-size: 11px; color: var(--dsw-alias-label-tertiary, #8c8c8c); font-variant-numeric: tabular-nums; }
.dsh-find-snippet { flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dsh-find-mark { background: var(--dsw-alias-bg-warning, #ffe08a); color: inherit; border-radius: 2px; }
.dsh-find-toggles { display: flex; gap: 4px; padding: 0 2px; }
.dsh-find-toggle { border: 1px solid var(--dsw-alias-border-l2, rgba(0,0,0,.12)); border-radius: 999px; background: transparent; color: var(--dsw-alias-label-secondary, #616161); font-size: 11px; line-height: 16px; padding: 1px 7px; cursor: pointer; }
.dsh-find-toggle[data-on='true'] { background: var(--dsw-alias-brand-primary, #4a7dff); border-color: transparent; color: #fff; }
`;

    function conversationScroller() {
      if (typeof document === 'undefined') return null;
      const candidates = document.querySelectorAll(SCOPES);
      for (let index = candidates.length - 1; index >= 0; index -= 1) {
        const candidate = candidates[index];
        if (candidate.getClientRects().length > 0) return candidate;
      }
      return null;
    }

    function collectTextNodes(root) {
      const nodes = [];
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
        acceptNode(node) {
          const value = node.nodeValue;
          if (value === null || value.length === 0 || value.trim() === '') return NodeFilter.FILTER_REJECT;
          const parent = node.parentElement;
          if (parent === null) return NodeFilter.FILTER_REJECT;
          const tag = parent.tagName;
          if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'NOSCRIPT' || tag === 'TEXTAREA' || tag === 'INPUT') {
            return NodeFilter.FILTER_REJECT;
          }
          return NodeFilter.FILTER_ACCEPT;
        },
      });
      while (walker.nextNode() !== null) nodes.push(walker.currentNode);
      return nodes;
    }

    function isReachable(node) {
      const element = node.parentElement;
      if (element === null || !element.isConnected) return false;
      if (element.closest('[hidden]') !== null) return false;
      return element.getClientRects().length > 0;
    }

    /**
     * 逐 UTF-16 单元小写化，保证下标与原文一一对应。
     * 只折叠"小写化后长度不变"的字符，所以 `İ`→`i̇` 这类长度变化的字符、
     * 以及非 BMP 的大小写对（`𐐀`/`𐐨`）不折叠；下标对齐不受影响。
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
    function compileMatcher(query, options = {}) {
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
                pattern.lastIndex = match.index + (text.codePointAt(match.index) > 0xffff ? 2 : 1);
              } else {
                const start = match.index;
                const end = start + length;
                const leftOk = !wholeWord || start === 0 || !WORD_CHAR.test(text[start - 1]);
                const rightOk = !wholeWord || end >= text.length || !WORD_CHAR.test(text[end]);
                if (leftOk && rightOk) hits.push([start, end]);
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

    /**
     * 把任意存储值收敛成一份合法偏好。
     * @param raw - 已 `JSON.parse` 的值，或 `null`。
     * @returns `{ wholeWord, regex, includeTools, autoGlobal }`。
     */
    function normalizePrefs(raw) {
      if (raw === null || typeof raw !== 'object') return { ...DEFAULT_PREFS };
      return {
        wholeWord: raw.wholeWord === true,
        regex: raw.regex === true,
        includeTools: raw.includeTools === true,
        autoGlobal: raw.autoGlobal !== false,
      };
    }

    /**
     * 合并一次偏好改动；未知键丢弃，值按布尔收敛。
     * @param base - 当前偏好（可残缺）。
     * @param patch - 本次改动。
     * @returns 合并后的完整偏好。
     */
    function mergePrefs(base, patch) {
      const merged = normalizePrefs(base);
      if (patch === null || typeof patch !== 'object') return merged;
      for (const key of Object.keys(DEFAULT_PREFS)) {
        if (!(key in patch)) continue;
        merged[key] = key === 'autoGlobal' ? patch[key] !== false : patch[key] === true;
      }
      return merged;
    }

    /**
     * 把片段按命中切段，供渲染 `<mark>`。
     * @param snippet - 单行片段。
     * @param query - 用户输入。
     * @param options - `{ wholeWord, regex }`。
     * @returns `{ text, hit }[]`；空串返回 `[]`，无命中返回单段。
     */
    function segmentSnippet(snippet, query, options = {}) {
      const text = typeof snippet === 'string' ? snippet : '';
      if (text === '') return [];
      const matcher = compileMatcher(query, options);
      if (matcher.kind !== 'literal' && matcher.kind !== 'regex') return [{ text, hit: false }];
      const hits = matcher.find(text, 200);
      if (hits.length === 0) return [{ text, hit: false }];
      const segments = [];
      let from = 0;
      for (const [start, end] of hits) {
        if (start < from) continue;
        if (start > from) segments.push({ text: text.slice(from, start), hit: false });
        segments.push({ text: text.slice(start, end), hit: true });
        from = end;
      }
      if (from < text.length) segments.push({ text: text.slice(from), hit: false });
      return segments;
    }

    function highlightRegistry() {
      if (typeof CSS === 'undefined' || CSS === null) return null;
      const registry = CSS.highlights;
      if (registry === undefined || registry === null) return null;
      return registry;
    }

    function clearHighlights() {
      const registry = highlightRegistry();
      if (registry === null) return;
      registry.delete(ALL_HIGHLIGHT);
      registry.delete(ACTIVE_HIGHLIGHT);
    }

    function paintHighlights(ranges, activeIndex) {
      const registry = highlightRegistry();
      if (registry === null || typeof Highlight !== 'function') return;
      const active = ranges[activeIndex];
      const others = [];
      for (let index = 0; index < ranges.length; index += 1) {
        if (index !== activeIndex) others.push(ranges[index]);
      }
      registry.set(ACTIVE_HIGHLIGHT, new Highlight(...(active === undefined ? [] : [active])));
      registry.set(ALL_HIGHLIGHT, new Highlight(...others));
    }

    function revealRange(range) {
      const scroller = conversationScroller();
      if (scroller === null) return;
      let rect = null;
      try {
        rect = range.getBoundingClientRect();
      } catch (error) {
        rect = null;
      }
      const scrollerRect = scroller.getBoundingClientRect();
      if (rect === null || (rect.width === 0 && rect.height === 0)) {
        const parent = range.startContainer.parentElement;
        if (parent !== null) parent.scrollIntoView({ block: 'center', behavior: 'auto' });
        return;
      }
      const offset = rect.top - scrollerRect.top + scroller.scrollTop;
      const target = offset - scrollerRect.height / 2 + rect.height / 2;
      scroller.scrollTop = Math.max(0, target);
    }

    function barGeometry() {
      const scroller = conversationScroller();
      if (scroller === null) return null;
      const rect = scroller.getBoundingClientRect();
      const width = Math.max(240, Math.min(400, Math.round(rect.width) - 40));
      return {
        top: Math.round(rect.top) + 8,
        right: Math.max(12, Math.round(window.innerWidth - rect.right) + 16),
        width,
      };
    }

    const IconSearch = h(
      'svg',
      { width: 16, height: 16, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': 'true' },
      h('circle', { cx: 7, cy: 7, r: 4.5, stroke: 'currentColor', strokeWidth: 1.4 }),
      h('path', { d: 'M10.4 10.4L14 14', stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round' }),
    );

    const IconArrow = (direction) =>
      h(
        'svg',
        {
          width: 14,
          height: 14,
          viewBox: '0 0 16 16',
          fill: 'none',
          'aria-hidden': 'true',
          style: { transform: direction === 'up' ? 'rotate(180deg)' : 'none' },
        },
        h('path', {
          d: 'M4.5 6.5L8 10l3.5-3.5',
          stroke: 'currentColor',
          strokeWidth: 1.5,
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
        }),
      );

    const IconClose = h(
      'svg',
      { width: 14, height: 14, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': 'true' },
      h('path', { d: 'M4 4l8 8M12 4l-8 8', stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round' }),
    );

    /**
     * 读偏好，损坏时回默认。
     * @returns `{ wholeWord, regex, includeTools, autoGlobal }`。
     */
    function loadPrefs() {
      try {
        const raw = window.localStorage.getItem(PREF_KEY);
        if (raw === null) return { ...DEFAULT_PREFS };
        return normalizePrefs(JSON.parse(raw));
      } catch (error) {
        return { ...DEFAULT_PREFS };
      }
    }

    /**
     * 写偏好；隐私模式下写不进去也不影响搜索。
     * @param prefs - 完整偏好。
     */
    function savePrefs(prefs) {
      try {
        window.localStorage.setItem(PREF_KEY, JSON.stringify(prefs));
      } catch (error) {
        /* 写不进去就只留内存态 */
      }
    }

    /**
     * 这一次全局检索该等多久才发请求。
     *
     * 开关只决定「自动检索要不要跑」，不能决定「手动触发能不能跑」——
     * 所以 `urgent`（⌘Enter）先于 `autoGlobal` 判定，关掉自动检索时手动仍然 0ms 直发。
     * @param options - `{ urgent, autoGlobal, regex }`。
     * @returns 毫秒延迟；`null` 表示这一次不发请求。
     */
    function globalDelay(options) {
      if (options?.regex === true) return null;
      if (options?.urgent === true) return 0;
      return options?.autoGlobal === true ? DEBOUNCE_GLOBAL_MS : null;
    }

    /**
     * 全局事件搜索：停顿 180ms 后发一次请求，输入变化即中止上一个。
     * 只在防抖回调里发请求；`manualTick` 变化（⌘Enter）时立刻发。
     * @param options - `{ sessionId, query, includeTools, wholeWord, regex, open, autoGlobal, manualTick, urgentRef }`。
     * @returns `{ status, hits, hasMore, elapsedMs }`，失败时 `status: 'failed'`。
     */
    function useEventSearch(options) {
      const { sessionId, query, includeTools, wholeWord, regex, open, autoGlobal, manualTick, urgentRef } = options;
      const [state, setState] = React.useState({ status: 'idle', hits: [], hasMore: false, elapsedMs: 0 });
      React.useEffect(() => {
        if (!open || typeof sessionId !== 'string' || sessionId === '' || query.trim().length < 2) {
          setState({ status: 'idle', hits: [], hasMore: false, elapsedMs: 0 });
          return undefined;
        }
        const urgent = urgentRef !== undefined && urgentRef.current === true;
        const delay = globalDelay({ urgent, autoGlobal, regex });
        if (delay === null) {
          // 手动关掉了自动检索（或正则态不支持历史检索）：不发请求，旧结果不刷新
          if (urgentRef !== undefined) urgentRef.current = false;
          setState({ status: 'idle', hits: [], hasMore: false, elapsedMs: 0 });
          return undefined;
        }
        const controller = new AbortController();
        let cancelled = false;
        let timedOut = false;
        let watchdog = null;
        setState((current) => ({ status: 'loading', hits: current.hits, hasMore: false, elapsedMs: 0 }));
        const timer = window.setTimeout(
          () => {
            watchdog = window.setTimeout(() => {
              timedOut = true;
              controller.abort();
            }, GLOBAL_TIMEOUT_MS);
            fetch(ROUTE, {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ sessionId, query, includeTools, wholeWord: wholeWord === true }),
              signal: controller.signal,
            })
              .then((response) => {
                if (!response.ok) throw new Error('HTTP ' + response.status);
                return response.json();
              })
              .then((payload) => {
                // 紧急标记只消费一次：请求有结果就复位，别让后续自动请求按 0ms 突发
                if (urgentRef !== undefined) urgentRef.current = false;
                if (cancelled) return;
                if (watchdog !== null) window.clearTimeout(watchdog);
                setState({
                  status: 'ready',
                  hits: Array.isArray(payload?.items) ? payload.items : [],
                  hasMore: payload?.hasMore === true,
                  elapsedMs: typeof payload?.elapsedMs === 'number' ? payload.elapsedMs : 0,
                });
              })
              .catch(() => {
                if (urgentRef !== undefined) urgentRef.current = false;
                if (cancelled) return;
                if (controller.signal.aborted && !timedOut) return;
                if (watchdog !== null) window.clearTimeout(watchdog);
                // 只在结果区降级，不抛给查找条
                setState({ status: 'failed', hits: [], hasMore: false, elapsedMs: 0 });
              });
          },
          delay,
        );
        return () => {
          cancelled = true;
          window.clearTimeout(timer);
          if (watchdog !== null) window.clearTimeout(watchdog);
          controller.abort();
        };
      }, [sessionId, query, includeTools, wholeWord, regex, open, autoGlobal, manualTick]);
      return state;
    }

    function FindBar(props) {
      const t = props.t;
      // 会话身份必须每帧重新解析：切会话后 DOM 上的 data-conversation-session 才是新会话，
      // 写死的 props.sessionId 只会指向挂载那一刻的会话。
      const resolved = typeof props.resolveSessionId === 'function' ? props.resolveSessionId() : null;
      const sessionId =
        typeof resolved === 'string' && resolved !== ''
          ? resolved
          : typeof props.sessionId === 'string' && props.sessionId !== ''
            ? props.sessionId
            : null;
      const [open, setOpen] = React.useState(false);
      const [query, setQuery] = React.useState('');
      const [prefs, setPrefs] = React.useState(loadPrefs);
      const [local, setLocal] = React.useState({ status: 'idle', total: 0, truncated: false });
      const [index, setIndex] = React.useState(0);
      const [geometry, setGeometry] = React.useState(null);
      const [activeSeq, setActiveSeq] = React.useState(null);
      const [manualTick, setManualTick] = React.useState(0);
      const [reloadTick, setReloadTick] = React.useState(0);

      const rangesRef = React.useRef([]);
      const indexRef = React.useRef(0);
      const inputRef = React.useRef(null);
      const urgentRef = React.useRef(false);

      indexRef.current = index;

      React.useEffect(() => {
        const listener = () => setOpen(true);
        openListeners.add(listener);
        // Task 8 写入方：跨会话跳转把待查关键词塞进这个 key
        const pending = window.sessionStorage.getItem('dsh-quick-find.pending');
        if (pending !== null && pending !== '') {
          window.sessionStorage.removeItem('dsh-quick-find.pending');
          setQuery(pending);
          setOpen(true);
        }
        return () => {
          openListeners.delete(listener);
        };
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
      }, [open, query, prefs.wholeWord, prefs.regex, reloadTick]);

      const events = useEventSearch({
        sessionId,
        query,
        includeTools: prefs.includeTools,
        wholeWord: prefs.wholeWord,
        regex: prefs.regex,
        open,
        autoGlobal: prefs.autoGlobal,
        manualTick,
        urgentRef,
      });

      const refresh = React.useCallback((next) => {
        const merged = mergePrefs(prefs, next);
        setPrefs(merged);
        savePrefs(merged);
      }, [prefs]);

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
          // 手动触发一次全局检索，跳过防抖等待
          event.preventDefault();
          urgentRef.current = true;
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
        if (typeof props.onLocate !== 'function') return;
        const pending = props.onLocate(seq);
        // 历史补进窗口后重跑一次已渲染层检索，否则"加载并高亮"只剩滚动
        if (pending !== null && pending !== undefined && typeof pending.then === 'function') {
          pending.then(() => setReloadTick((tick) => tick + 1));
        }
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

      const snippetNode = (hit) => {
        const segments = segmentSnippet(hit.snippet, query, { wholeWord: prefs.wholeWord, regex: prefs.regex });
        if (segments.length <= 1) return h('span', { className: 'dsh-find-snippet' }, hit.snippet);
        return h(
          'span',
          { className: 'dsh-find-snippet' },
          segments.map((segment, position) =>
            segment.hit ? h('mark', { key: 'm' + position, className: 'dsh-find-mark' }, segment.text) : segment.text,
          ),
        );
      };

      const renderToggles = () => {
        const toggle = (key, label) =>
          h(
            'button',
            {
              type: 'button',
              key,
              className: 'dsh-find-toggle',
              'data-on': String(prefs[key] === true),
              'aria-pressed': String(prefs[key] === true),
              onClick: () => refresh({ [key]: prefs[key] !== true }),
            },
            label,
          );
        return h(
          'div',
          { className: 'dsh-find-toggles', role: 'group', 'aria-label': t('prefs') },
          toggle('wholeWord', t('whole')),
          toggle('regex', t('regex')),
          toggle('includeTools', t('include-tools')),
          toggle('autoGlobal', t('auto-global')),
        );
      };

      // 已渲染层：只有一行分组标题 + 顶部计数，命中本身靠 CSS Highlighter 画
      const renderLocalSection = () =>
        h('div', { className: 'dsh-find-group', role: 'listitem', key: 'local' }, t('group-loaded') + ' · ' + String(local.total));

      const renderGlobalSection = () => {
        // 全局层只会字面量匹配：正则开着时明确告诉用户，而不是发一个语义不同的请求
        if (prefs.regex === true) {
          return [h('div', { className: 'dsh-find-group', role: 'listitem', key: 'literal-only' }, t('global-literal-only'))];
        }
        if (events.status === 'loading' && events.hits.length === 0) {
          return [h('div', { className: 'dsh-find-group', role: 'listitem', key: 'loading' }, t('global-loading'))];
        }
        if (events.status === 'failed') {
          // 降级为一行提示：不展示原始错误，不影响已渲染层
          return [h('div', { className: 'dsh-find-group', role: 'listitem', key: 'failed' }, t('global-failed'))];
        }
        if (events.status === 'ready' && events.hits.length === 0) {
          return [h('div', { className: 'dsh-find-group', role: 'listitem', key: 'empty' }, t('global-empty'))];
        }
        const rows = [];
        if (events.status === 'ready') {
          rows.push(
            h(
              'div',
              { className: 'dsh-find-group', role: 'listitem', key: 'summary' },
              t('global-summary', { count: events.hits.length, ms: events.elapsedMs }),
            ),
          );
        }
        for (const hit of events.hits) {
          rows.push(
            h(
              'button',
              {
                type: 'button',
                key: 'seq-' + hit.seq,
                className: 'dsh-find-row',
                role: 'listitem',
                'data-active': String(activeSeq === hit.seq),
                title: hit.role + ' · #' + hit.seq,
                onClick: () => openSeq(hit.seq),
              },
              h('span', { className: 'dsh-find-seq' }, '#' + hit.seq),
              snippetNode(hit),
            ),
          );
        }
        if (events.hasMore) {
          rows.push(
            h('div', { className: 'dsh-find-group', role: 'listitem', key: 'more' }, t('global-truncated', { count: events.hits.length })),
          );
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
        renderToggles(),
        h(
          'div',
          { className: 'dsh-find-list', role: 'list' },
          renderLocalSection(),
          renderGlobalSection(),
        ),
        hint === null ? null : h('div', { className: 'dsh-find-hint' }, hint),
      );

      return createPortal(bar, document.body);
    }


    function FindTrigger(props) {
      const t = props.t;
      return h(
        'button',
        {
          type: 'button',
          className: 'dsh-find-trigger',
          title: t('trigger'),
          'aria-label': t('trigger'),
          onClick: () => requestOpen(),
        },
        IconSearch,
      );
    }

    function apply(ctx) {
      const language = (typeof navigator === 'object' && navigator !== null ? navigator.language : '') || '';
      let dict = language.toLowerCase().startsWith('zh') ? DICTS.zh : DICTS.en;
      let bound = null;

      const locale = typeof ctx.get === 'function' ? ctx.get('locale') : undefined;
      if (locale !== undefined && locale !== null && typeof locale.register === 'function' && typeof locale.bind === 'function') {
        try {
          ctx.effect(() => locale.register('session-find', DICTS), 'session-find: dictionaries');
          const candidate = locale.bind('session-find');
          if (typeof candidate === 'function') bound = candidate;
          dict = DICTS.zh;
        } catch (error) {
          bound = null;
        }
      }

      const t = (key, params) => {
        let value;
        if (bound !== null) {
          try {
            value = bound(key, params);
          } catch (error) {
            value = undefined;
          }
        }
        if (typeof value !== 'string' || value === '') value = dict[key];
        if (typeof value !== 'string') value = String(key);
        if (params === undefined) return value;
        return value.replace(/\{(\w+)\}/g, (match, name) => (name in params ? String(params[name]) : match));
      };

      ctx.effect(() => {
        const style = document.createElement('style');
        style.dataset.sessionFind = 'styles';
        style.textContent = CSS_TEXT;
        document.head.appendChild(style);
        return () => style.remove();
      }, 'session-find: styles');

      let shortcutBound = false;
      const shortcuts = typeof ctx.get === 'function' ? ctx.get('shortcuts') : undefined;
      if (shortcuts !== undefined && shortcuts !== null && typeof shortcuts.register === 'function') {
        try {
          const defaults = {};
          for (const runtime of RUNTIMES) defaults[runtime] = { code: 'KeyF', modifiers: ['primary'] };
          ctx.effect(
            () =>
              shortcuts.register({
                id: 'session.find',
                label: () => t('trigger'),
                aliases: ['find', 'search', '查找'],
                defaults,
                regions: ['page', 'editable', 'terminal'],
                resolve: () => ({ status: 'handled', run: () => requestOpen() }),
              }),
            'session-find: shortcut',
          );
          shortcutBound = true;
        } catch (error) {
          shortcutBound = false;
        }
      }

      if (!shortcutBound) {
        ctx.effect(() => {
          const onKeyDown = (event) => {
            if (event.defaultPrevented) return;
            if (!(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey) return;
            if (typeof event.key !== 'string' || event.key.toLowerCase() !== 'f') return;
            event.preventDefault();
            event.stopPropagation();
            requestOpen();
          };
          document.addEventListener('keydown', onKeyDown, true);
          return () => document.removeEventListener('keydown', onKeyDown, true);
        }, 'session-find: keydown');
      }

      // sessionId 优先读 DOM 属性（宿主自己在 stop-shortcut 里也是这么读的），
      // 取不到再退回 uiSession 当前绑定的 key（hero/首页态 DOM 上没有该属性）。
      const readSessionId = () => {
        const holder =
          (conversationScroller() ?? document.querySelector(SCOPES))?.closest('[data-conversation-session]') ?? null;
        const value = holder === null ? undefined : holder.dataset.conversationSession;
        if (typeof value === 'string' && value !== '') return value;
        try {
          const uiSession = typeof ctx.get === 'function' ? ctx.get('uiSession') : undefined;
          const key = uiSession?.adapter?.current?.getSnapshot?.()?.key;
          return typeof key === 'string' && key !== '' ? key : null;
        } catch (error) {
          return null;
        }
      };

      // 点历史命中：把该 seq 之前的历史分页补进窗口（ISession.loadThrough），
      // 返回 promise，FindBar 在它落地后重跑一次已渲染层检索（否则"加载并高亮"只剩滚动）。
      // 任何失败都只留一条 info，不影响查找条。
      const onLocate = (seq) => {
        const sessionId = readSessionId();
        try {
          const sessions = typeof ctx.get === 'function' ? ctx.get('sessions') : undefined;
          const session = sessionId === null ? undefined : sessions?.binding?.(sessionId)?.session;
          if (typeof session?.loadThrough === 'function') {
            return Promise.resolve(session.loadThrough(seq)).catch(() => undefined);
          }
        } catch (error) {
          /* 定位失败不影响其他命中 */
        }
        console.info('dsh-quick-find: hit at seq', seq);
        return Promise.resolve();
      };

      ctx.slots.inject('shell.overlay', () =>
        ctx.slots.register({ name: 'shell.overlay', id: 'session-find', order: 200 }, () =>
          h(FindBar, { t, resolveSessionId: readSessionId, onLocate }),
        ),
      );

      ctx.slots.inject('conversation.session.header.utilities', () =>
        ctx.slots.register(
          { name: 'conversation.session.header.utilities', id: 'session-find', order: 90, label: () => t('trigger') },
          () => h(FindTrigger, { t }),
        ),
      );
    }

    return {
      inject: ['slots', 'uiSession'],
      apply,
      __test: { compileMatcher, foldCase, splitByWindow, normalizePrefs, mergePrefs, segmentSnippet, globalDelay },
    };
  },
});
