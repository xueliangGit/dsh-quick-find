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
    const PENDING_KEY = 'dsh-quick-find.pending';
    /** 点"加载到 N 附近"后多久没进展就恢复按钮可点（真实加载不取消）。 */
    const LOAD_WATCHDOG_MS = 800;
    /** 上一页还在飞时，最多等它多久再补一次请求。 */
    const LOAD_IDLE_WAIT_MS = 600;
    /** stalled 之后的有界复查：间隔与总时长。 */
    const LOAD_RECHECK_MS = 200;
    const LOAD_RECHECK_TOTAL_MS = 3000;
    /** 跨会话待查词留给重挂载实例的消费窗口，过后清掉避免下次启动误开。 */
    const PENDING_TTL_MS = 1500;
    const WORD_CHAR = /[\p{L}\p{N}_]/u;
    const DEFAULT_PREFS = { caseSensitive: false, wholeWord: false, regex: false, includeTools: false, autoGlobal: true };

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
        'case-sensitive': '区分大小写',
        whole: '整词',
        regex: '正则',
        'include-tools': '含工具输出',
        'auto-global': '自动搜历史',
        'hint-case': '区分大小写：开启后 User 与 user 视为不同',
        'hint-whole': '整词匹配：开启后 cat 不再命中 concatenate',
        'hint-whole-regex': '正则模式下整词不可用：词边界请自己写 \\b',
        'hint-regex': '正则表达式：查询串按正则解释；历史检索会暂停',
        'hint-tools': '含工具输出：命令结果与工具返回也参与搜索',
        'hint-auto': '自动搜历史：停止输入后自动检索本会话更早历史；关闭后需手动触发（⌘/Ctrl+Enter）',
        'global-summary': '历史 · {count} 条 / {ms}ms',
        'global-loading': '正在搜历史…',
        'global-failed': '历史检索不可用',
        'global-host-missing': '宿主端未加载：请完全退出并重启应用（不是只刷新窗口）',
        'global-unsupported': '宿主版本不支持历史检索，请升级 DeepSeek Harness',
        'global-empty': '历史上没有匹配',
        'global-truncated': '仅显示前 {count} 条',
        'global-literal-only': '历史检索仅支持字面量（关掉正则后再试）',
        'bad-regex': '正则写错了，已停止搜索',
        'go-load': '加载到 #{seq} 附近',
        'load-loading': '加载中…',
        'load-stalled': '该位置已不在可加载范围',
        'load-no-window': '读不到会话窗口，无法确认这条历史的位置',
        'load-head': '已到最早的历史，无法再加载',
        'load-slow': '历史加载较慢，仍在进行…',
        occurrences: '{count} 处',
        'load-at-head': '已到最早',
        'group-other': '其他会话',
        'other-session': '其他会话',
        'nav-failed': '无法切换到该会话',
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
        'case-sensitive': 'Match case',
        whole: 'Whole word',
        regex: 'Regex',
        'include-tools': 'Include tool output',
        'auto-global': 'Auto history',
        'hint-case': 'Match case: with this on, User and user are different',
        'hint-whole': 'Whole word: with this on, cat no longer matches concatenate',
        'hint-whole-regex': 'Unavailable under regex: write \\b yourself for word boundaries',
        'hint-regex': 'Regex: the query is read as a regular expression; history search pauses',
        'hint-tools': 'Include tool output: command results and tool returns are searched too',
        'hint-auto': 'Auto history: search earlier history after you stop typing; when off, trigger it manually (⌘/Ctrl+Enter)',
        'global-summary': 'History · {count} / {ms}ms',
        'global-loading': 'Searching history…',
        'global-failed': 'History search unavailable',
        'global-host-missing': 'Host half not loaded — quit and relaunch the app (a window reload is not enough)',
        'global-unsupported': 'This DeepSeek Harness version has no history search; please upgrade',
        'global-empty': 'No history match',
        'global-truncated': 'Showing first {count}',
        'global-literal-only': 'History search is literal only (turn regex off)',
        'bad-regex': 'Bad regex, search stopped',
        'go-load': 'Load around #{seq}',
        'load-loading': 'Loading…',
        'load-stalled': 'That position is no longer reachable',
        'load-no-window': 'Cannot read the session window, so that position is unconfirmed',
        'load-head': 'Already at the start of history',
        'load-slow': 'History is still loading…',
        occurrences: '{count} hits',
        'load-at-head': 'At start',
        'group-other': 'Other sessions',
        'other-session': 'Other session',
        'nav-failed': 'Could not switch to that session',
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
.dsh-find-row:disabled { opacity: 0.6; cursor: default; }
.dsh-find-row:disabled:hover { background: transparent; }
.dsh-find-seq { flex: 0 0 auto; font-size: 11px; color: var(--dsw-alias-label-tertiary, #8c8c8c); font-variant-numeric: tabular-nums; }
.dsh-find-snippet { flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dsh-find-mark { background: var(--dsw-alias-bg-warning, #ffe08a); color: inherit; border-radius: 2px; }
.dsh-find-toggles { display: flex; gap: 4px; padding: 0 2px; }
.dsh-find-toggle { border: 1px solid var(--dsw-alias-border-l2, rgba(0,0,0,.12)); border-radius: 999px; background: transparent; color: var(--dsw-alias-label-secondary, #616161); font-size: 11px; line-height: 16px; padding: 1px 7px; cursor: pointer; }
.dsh-find-toggle[data-on='true'] { background: var(--dsw-alias-brand-primary, #4a7dff); border-color: transparent; color: #fff; }
.dsh-find-toggle[disabled] { opacity: .4; cursor: not-allowed; }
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
     * @param options - `{ wholeWord, regex, caseSensitive }`；`caseSensitive` 缺省为 false。
     * @returns `{ kind, error?, find(text, limit?) }`，`find` 返回 `[start, end][]`。
     */
    function compileMatcher(query, options = {}) {
      const wholeWord = options.wholeWord === true;
      const caseSensitive = options.caseSensitive === true;
      const trimmed = query.trim();
      if (trimmed === '') return { kind: 'idle', find: () => [] };
      if (options.regex === true) {
        let pattern;
        try {
          pattern = new RegExp(trimmed, caseSensitive ? 'gu' : 'giu');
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
      // 区分大小写时直接用原文比，两边都不折叠；不敏感时两侧都折叠
      const needle = caseSensitive ? trimmed : foldCase(trimmed);
      return {
        kind: 'literal',
        find(text, limit = MAX_MATCHES) {
          const hits = [];
          const haystack = caseSensitive ? text : foldCase(text);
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
     * 从事件源快照里读出已加载窗口的 seq 区间。
     * @param snapshot - `binding.eventSource.getSnapshot()` 的返回值 `{ entries, hasMore }`。
     * @returns `{ from, to, hasMore }`；窗口为空或读不到时 `from`/`to` 为 null。
     */
    function windowFromSnapshot(snapshot) {
      const entries = Array.isArray(snapshot?.entries) ? snapshot.entries : [];
      let from = null;
      let to = null;
      for (const entry of entries) {
        const seq = entry?.event?.seq;
        if (typeof seq !== 'number' || Number.isFinite(seq) === false) continue;
        if (from === null || seq < from) from = seq;
        if (to === null || seq > to) to = seq;
      }
      return { from, to, hasMore: snapshot?.hasMore !== false };
    }

    /**
     * 从 chat view 的 nodes 里挑出"渲染 targetSeq 的那一块"。
     *
     * 每个 node 带 `anchorSeq`（它对应的事件序号）和 `key`（DOM 上
     * data-chat-node-key 的值）。取 anchorSeq 最大且不超过 targetSeq 的节点 ——
     * 它就是包含这条事件的渲染块。折叠渲染下同一块里可能挤多条事件，但块
     * 身份是 1:1 的，这正是"片段文本"和"宿主累计下标"都做不到的。
     * @param targetSeq - 目标事件序号。
     * @param nodes - chat view 的 node 集合（可迭代，元素带 anchorSeq/key/location）。
     * @returns `{ nodeKey, anchorSeq, turn }`；拿不到时返回 null。
     */
    function pickAnchorNode(targetSeq, nodes) {
      if (typeof targetSeq !== 'number' || Number.isFinite(targetSeq) === false) return null;
      if (nodes === undefined || nodes === null || typeof nodes.values !== 'function') return null;
      let best = null;
      for (const node of nodes.values()) {
        const anchorSeq = node?.anchorSeq;
        if (typeof anchorSeq !== 'number' || Number.isFinite(anchorSeq) === false || anchorSeq > targetSeq) continue;
        if (typeof node.key !== 'string' || node.key === '') continue;
        if (best === null || anchorSeq > best.anchorSeq) {
          const location = node.location;
          const turn =
            (location?.kind === 'turn' || location?.kind === 'step') && typeof location?.turn?.turn === 'number'
              ? location.turn.turn
              : null;
          best = { nodeKey: node.key, anchorSeq, turn };
        }
      }
      return best;
    }

    /**
     * 一条命中相对已加载窗口的位置，决定点它要不要补历史。
     * @param seq - 命中的 seq。
     * @param window - `windowFromSnapshot` 的结果。
     * @returns `inside` 已在窗口内；`after` 比窗口新；`load` 比窗口老且还有更早的页；
     *          `head` 比窗口老但已到日志头；`unknown` 窗口未知。
     */
    function locateAction(seq, window) {
      if (typeof seq !== 'number' || Number.isFinite(seq) === false) return 'unknown';
      if (window === null || window === undefined) return 'unknown';
      // 只需要下界就能判"要不要补历史"：上界读不到时按"在窗口内"处理，
      // 这样宿主的 eventSource 快照形状变了也不会把点击变成静默 no-op。
      if (typeof window.from !== 'number') return 'unknown';
      if (seq < window.from) return window.hasMore === false ? 'head' : 'load';
      if (typeof window.to === 'number' && seq > window.to) return 'after';
      return 'inside';
    }

    /**
     * 比较加载前后的窗口，判断这一次 `loadThrough` 有没有真的把目标拉进来。
     * @param before - 加载前的 `windowFromSnapshot`。
     * @param after - 加载后的 `windowFromSnapshot`。
     * @param seq - 目标 seq。
     * @returns `covered` 目标已进窗口；`advanced` 窗口变大了但还没覆盖；
     *          `stalled` 一点没动。
     */
    function loadProgress(before, after, seq) {
      if (typeof seq === 'number' && after !== null && after !== undefined) {
        if (typeof after.from === 'number' && typeof after.to === 'number' && seq >= after.from && seq <= after.to) {
          return 'covered';
        }
      }
      const beforeFrom = typeof before?.from === 'number' ? before.from : null;
      const afterFrom = typeof after?.from === 'number' ? after.from : null;
      if (afterFrom !== null && (beforeFrom === null || afterFrom < beforeFrom)) return 'advanced';
      return 'stalled';
    }

    /**
     * 一次补历史尝试之后该做什么。纯判定，不碰 I/O，便于单测。
     * @param before - 尝试前的窗口。
     * @param after - 尝试后的窗口。
     * @param seq - 目标 seq。
     * @param busy - 尝试后宿主是否仍在翻页（`loadingOlder`）。
     * @param attempt - 本次是第几次尝试（从 1 开始）。
     * @returns `done` 目标已覆盖或窗口已前移；`retry` 宿主仍在翻页且还没重试过；
     *          `slow` 宿主仍在翻页但重试额度用尽（交给有界复查）；
     *          `stalled` 不忙也没进展。
     */
    function planLoad(before, after, seq, busy, attempt) {
      if (loadProgress(before, after, seq) !== 'stalled') return 'done';
      if (busy === true) return attempt <= 1 ? 'retry' : 'slow';
      return 'stalled';
    }

    /**
     * 把任意存储值收敛成一份合法偏好。
     * @param raw - 已 `JSON.parse` 的值，或 `null`。
     * @returns `{ caseSensitive, wholeWord, regex, includeTools, autoGlobal }`。
     */
    function normalizePrefs(raw) {
      if (raw === null || typeof raw !== 'object') return { ...DEFAULT_PREFS };
      return {
        caseSensitive: raw.caseSensitive === true,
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
     * @param options - `{ wholeWord, regex, caseSensitive }`。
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
     * 全局检索失败要降级成哪一行提示。
     *
     * 三种失败要分开说，因为用户要做的事完全不同：
     * 404 = 宿主的插件半没加载（路由不存在），提示重启应用；
     * 501 = 宿主版本没有 `sessionQuery` 服务，要升级；
     * 其他（500/网络/超时）= 这条链路暂时坏了，等一会儿再试。
     * @param statusCode - HTTP 状态码；网络错误、超时、解析失败都没有。
     * @returns `'host-missing'` / `'unsupported'` / `'failed'`。
     */
    function globalFailureStatus(statusCode) {
      if (statusCode === 404) return 'host-missing';
      return statusCode === 501 ? 'unsupported' : 'failed';
    }

    /**
     * 「其他会话」这一层要不要发请求。
     *
     * 它与会话内历史层共用宿主的字面量通道（`sessions.search`），所以判据必须一致：
     * 正则态下历史层已经暂停，这里若照发，正则源码会被当字面量去搜
     * —— `err\d+` 搜出 0 条、`.*` 近乎全量命中，语义正好相反。
     * @param options - `{ open, autoGlobal, regex, query }`。
     * @returns 是否发请求。
     */
    function shouldSearchOthers(options = {}) {
      if (options.open !== true) return false;
      if (options.autoGlobal !== true) return false;
      if (options.regex === true) return false;
      return typeof options.query === 'string' && options.query.trim().length >= 2;
    }

    /**
     * 全局事件搜索：停顿 180ms 后发一次请求，输入变化即中止上一个。
     * 只在防抖回调里发请求；`manualTick` 变化（⌘Enter）时立刻发。
     * @param options - `{ sessionId, query, includeTools, wholeWord, caseSensitive, regex, open, autoGlobal, manualTick, urgentRef }`。
     * @returns `{ status, hits, hasMore, elapsedMs }`，失败时 `status: 'failed'`。
     */
    function useEventSearch(options) {
      const { sessionId, query, includeTools, wholeWord, caseSensitive, regex, open, autoGlobal, manualTick, urgentRef } = options;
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
              // caseSensitive 缺省即 false，老宿主读到未知字段也不会出错
              body: JSON.stringify({
                sessionId,
                query,
                includeTools,
                wholeWord: wholeWord === true,
                caseSensitive: caseSensitive === true,
              }),
              signal: controller.signal,
            })
              .then((response) => {
                if (!response.ok) {
                  const failure = new Error('HTTP ' + response.status);
                  failure.statusCode = response.status;
                  throw failure;
                }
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
              .catch((error) => {
                if (urgentRef !== undefined) urgentRef.current = false;
                if (cancelled) return;
                if (controller.signal.aborted && !timedOut) return;
                if (watchdog !== null) window.clearTimeout(watchdog);
                // 只在结果区降级，不抛给查找条
                setState({ status: globalFailureStatus(error?.statusCode), hits: [], hasMore: false, elapsedMs: 0 });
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
      }, [sessionId, query, includeTools, wholeWord, caseSensitive, regex, open, autoGlobal, manualTick]);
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
      const [others, setOthers] = React.useState([]);
      const [loadState, setLoadState] = React.useState({ seq: null, status: 'idle' });
      // 跳转诊断：落在哪个节点、节点内几处、取第几处。只在一行灰字里显示，
      // 用来区分"锚点没拿到（退化成片段兜底）"和"锚点拿到了但第 k 处取偏"。
      const [probe, setProbe] = React.useState(null);

      const rangesRef = React.useRef([]);
      const indexRef = React.useRef(0);
      const inputRef = React.useRef(null);
      const urgentRef = React.useRef(false);
      const loadRef = React.useRef({ seq: null, promise: null });
      const targetSnippetRef = React.useRef(null);
      // 宿主给的是"这条事件之前累计多少处命中"，比片段文本可靠得多：
      // 一段超长工具输出里同一个片段会重复几十次，靠文本认只能认到第一处。
      const targetOrdinalRef = React.useRef(null);
      // 点的那条的权威锚点：{ nodeKey, anchorSeq, turn }，来自 uiConversation 快照
      // 的 node.anchorSeq→node.key 映射，DOM 上对应 [data-chat-node-key]。
      const targetAnchorRef = React.useRef(null);
      const targetSeqRef = React.useRef(null);
      const targetQueryRef = React.useRef(null);
      const pendingRef = React.useRef(0);

      indexRef.current = index;

      React.useEffect(() => {
        const listener = () => setOpen(true);
        openListeners.add(listener);
        // 跨会话跳转把待查关键词塞进这个 key，重挂载时接手
        const raw = window.sessionStorage.getItem(PENDING_KEY);
        if (raw !== null && raw !== '') {
          window.sessionStorage.removeItem(PENDING_KEY);
          let pending = raw;
          try {
            const parsed = JSON.parse(raw);
            if (parsed !== null && typeof parsed === 'object' && typeof parsed.term === 'string') pending = parsed.term;
          } catch (error) {
            /* 老格式就是裸查询串 */
          }
          if (pending !== '') {
            setQuery(pending);
            setOpen(true);
          }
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
        let frame = 0;
        let retried = false;
        /**
         * 补历史落地后定位到"用户点的那条"。
         *
         * 权威依据是点击时从 uiConversation 快照解析出的锚点 `{ nodeKey, turn }`：
         * 快照里每个 chat node 带 `anchorSeq`（事件序号）和 `key`，DOM 上同 key 的
         * 元素带 `data-chat-node-key`，于是"第几条 range 落在那个节点里"是可判定的，
         * 不再依赖"宿主累计下标 == DOM 顺序"这种对折叠渲染不成立的前提。
         *
         * 落在目标节点里的 range 可能有多处，用 `ordinal`（该事件在节点内的命中
         * 序号）取其中第 k 处；没有锚点时退回片段文本匹配。
         */
        const pickIndex = (ranges) => {
          if (ranges.length === 0) return 0;
          const anchor = targetAnchorRef.current;
          if (anchor !== null && typeof props.anchorRanges === 'function') {
            const inNode = props.anchorRanges(anchor, ranges);
            if (inNode.length > 0) {
              const ordinal = targetOrdinalRef.current;
              const k = typeof ordinal === 'number' ? ordinal : 0;
              return inNode[Math.max(0, Math.min(k, inNode.length - 1))];
            }
          }
          // 没有锚点时的兜底：按"片段在哪个渲染块里"给块打分，落到最像那一段的块。
          // 只比单个文本节点的 nodeValue 是不够的——正文被拆成很多文本节点，
          // 片段几乎永远不会完整落在其中一个里，于是一律返回 0（实测就是"每条都跳同一点"）。
          const target = targetSnippetRef.current;
          if (typeof target !== 'string') return 0;
          const parts = target
            .split('…')
            .map((part) => foldCase(part.trim()))
            .filter((part) => part.length >= 4)
            .sort((left, right) => right.length - left.length);
          if (parts.length === 0) return 0;
          const nodeOf = (range) => {
            const container = range.startContainer;
            const el = container?.nodeType === 1 ? container : container?.parentElement;
            return typeof el?.closest === 'function' ? el.closest('[data-chat-node-key]') : null;
          };
          const buckets = new Map();
          for (let at = 0; at < ranges.length; at += 1) {
            const el = nodeOf(ranges[at]);
            if (el === null) continue;
            const key = typeof el.dataset?.chatNodeKey === 'string' ? el.dataset.chatNodeKey : '';
            if (buckets.has(key)) continue;
            const text = foldCase(typeof el.textContent === 'string' ? el.textContent : '');
            let score = 0;
            for (const part of parts) {
              if (text.includes(part)) {
                score = part.length;
                break;
              }
            }
            buckets.set(key, { first: at, score });
          }
          let best = null;
          for (const bucket of buckets.values()) {
            if (best === null || bucket.score > best.score) best = bucket;
          }
          return best === null ? 0 : best.first;
        };
        const runSearch = () => {
          if (cancelled) return;
          // 锚点只在"这一次跳转 + 它的补历史 re-search"里有效：用户改了查询词
          // 还拿着旧锚点选 range，会把视图一次次拽回上一条命中。
          if (targetQueryRef.current !== null && targetQueryRef.current !== query) {
            targetQueryRef.current = null;
            targetSeqRef.current = null;
            targetAnchorRef.current = null;
            targetOrdinalRef.current = null;
            targetSnippetRef.current = null;
            setProbe(null);
          }
          const matcher = compileMatcher(query, {
            wholeWord: prefs.wholeWord,
            regex: prefs.regex,
            caseSensitive: prefs.caseSensitive,
          });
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
          // 历史刚补进来：点击时还不存在的节点现在挂上了，锚点要按最新快照重算，
          // 否则这次 re-search 仍会拿点击时的 null 锚点退回片段匹配。
          if (targetSeqRef.current !== null) {
            const fresh = resolveJumpTarget(targetSeqRef.current);
            if (fresh.anchor !== null) {
              targetAnchorRef.current = fresh.anchor;
              targetOrdinalRef.current = fresh.ordinal;
            }
          }
          const pick = pickIndex(ranges);
          setIndex(pick);
          paintHighlights(ranges, pick);
          if (ranges.length > 0) revealRange(ranges[pick]);
          if (targetSeqRef.current !== null) {
            const anchor = targetAnchorRef.current;
            const nodeKey = anchor !== null && typeof anchor === 'object' ? anchor.nodeKey : null;
            const inNode =
              anchor !== null && typeof props.anchorRanges === 'function' ? props.anchorRanges(anchor, ranges).length : 0;
            setProbe(
              nodeKey === null
                ? '诊断：无锚点（片段兜底）· seq ' + targetSeqRef.current
                : '诊断：锚点 ' + nodeKey + ' · 节点内 ' + inNode + ' 处 · 取第 ' + pick + ' 处',
            );
          }
          if (targetAnchorRef.current !== null || targetSnippetRef.current !== null) {
            // 跳转调试用：落点到底是"按锚点"还是"按片段"一眼可见
            console.info('dsh-quick-find: jump', {
              anchor: targetAnchorRef.current,
              ordinal: targetOrdinalRef.current,
              picked: pick,
              ranges: ranges.length,
              snippet: targetSnippetRef.current === null ? null : targetSnippetRef.current.slice(0, 40),
            });
          }
          if (ranges.length === 0 && reloadTick > 0 && retried === false) {
            // 补进来的历史可能还没 commit：下一帧再看一次，只补一次，避免空转
            retried = true;
            frame = window.requestAnimationFrame(() => {
              frame = 0;
              runSearch();
            });
          }
        };
        const timer = window.setTimeout(runSearch, SEARCH_DELAY_MS);
        return () => {
          cancelled = true;
          window.clearTimeout(timer);
          if (frame !== 0) window.cancelAnimationFrame(frame);
        };
      }, [open, query, prefs.wholeWord, prefs.regex, prefs.caseSensitive, reloadTick]);

      const events = useEventSearch({
        sessionId,
        query,
        includeTools: prefs.includeTools,
        wholeWord: prefs.wholeWord,
        caseSensitive: prefs.caseSensitive,
        regex: prefs.regex,
        open,
        autoGlobal: prefs.autoGlobal,
        manualTick,
        urgentRef,
      });

      /**
       * 解析某条命中的落点：锚点 + 节点内命中序号。锚点在历史补进来之前可能
       * 拿不到，所以点击时算一次、补历史落地后的 re-search 再算一次（同一函数）。
       * @param seq - 目标事件序号。
       * @returns `{ anchor, ordinal }`，拿不到锚点时 anchor 为 null、ordinal 退回宿主值。
       */
      const resolveJumpTarget = (seq) => {
        const anchor = typeof props.resolveAnchor === 'function' ? props.resolveAnchor(seq) : null;
        if (anchor === null) return { anchor: null, ordinal: null };
        // 同节点里排在它前面的命中处数之和 = 节点内第 k 处；events.hits 按 seq 升序
        let cursor = 0;
        const hits = Array.isArray(events.hits) ? events.hits : [];
        for (const hit of hits) {
          if (hit.seq === seq) break;
          const hitAnchor = typeof props.resolveAnchor === 'function' ? props.resolveAnchor(hit.seq) : null;
          if (hitAnchor !== null && hitAnchor.nodeKey === anchor.nodeKey) {
            cursor += typeof hit.occurrences === 'number' ? hit.occurrences : 1;
          }
        }
        return { anchor, ordinal: cursor };
      };

      /**
       * 读当前会话的「已加载窗口 + 是否正在翻页」。
       * 读不到就当窗口未知：不做"加载"承诺，也不拦点击。
       * @returns `{ from, to, hasMore, busy }`。
       */
      const readWindow = React.useCallback(() => {
        const fallback = { from: null, to: null, hasMore: true, busy: false };
        if (typeof props.readWindow !== 'function') return fallback;
        try {
          const value = props.readWindow();
          return value === null || value === undefined ? fallback : value;
        } catch (error) {
          return fallback;
        }
      }, [props.readWindow]);

      /** 只读端口：跨会话检索用；拿不到就静默不给这一组。 */
      const readSessions = () => {
        if (typeof props.getSessions !== 'function') return undefined;
        try {
          return props.getSessions();
        } catch (error) {
          return undefined;
        }
      };

      // 换词或换会话后，上一条定位提示（到顶/卡住/切会话失败）不再成立
      React.useEffect(() => {
        setLoadState({ seq: null, status: 'idle' });
        targetSnippetRef.current = null;
        targetOrdinalRef.current = null;
        targetAnchorRef.current = null;
        targetSeqRef.current = null;
      }, [query, sessionId]);

      // 其他会话：与会话内历史检索同一套开关（关掉"自动搜历史"就不再发请求）
      React.useEffect(() => {
        // 正则态一并暂停：这一层同样只支持字面量，别把正则源码当字面量丢给 sessions.search
        if (!shouldSearchOthers({ open, autoGlobal: prefs.autoGlobal, regex: prefs.regex, query })) {
          setOthers([]);
          return undefined;
        }
        const sessions = readSessions();
        if (sessions === undefined || sessions === null || typeof sessions.search !== 'function') {
          setOthers([]);
          return undefined;
        }
        const controller = new AbortController();
        let cancelled = false;
        const timer = window.setTimeout(() => {
          let pending;
          try {
            pending = sessions.search(query, controller.signal);
          } catch (error) {
            if (!cancelled) setOthers([]);
            return;
          }
          Promise.resolve(pending)
            .then((result) => {
              if (cancelled || controller.signal.aborted) return;
              const items = result?.ok === false ? [] : (result?.value?.items ?? []);
              // 同一会话只留第一条；有当前会话 id 时把它排除（hero 态读不到 id 就不排除）
              const seen = new Set();
              const unique = [];
              for (const item of items) {
                const id = item?.sessionId;
                if (typeof id !== 'string' || id === '') continue;
                if (typeof sessionId === 'string' && id === sessionId) continue;
                if (seen.has(id)) continue;
                seen.add(id);
                unique.push(item);
              }
              setOthers(unique);
            })
            .catch(() => {
              if (!cancelled) setOthers([]);
            });
        }, DEBOUNCE_GLOBAL_MS);
        return () => {
          cancelled = true;
          window.clearTimeout(timer);
          controller.abort();
        };
      }, [open, query, prefs.autoGlobal, prefs.regex, sessionId, props.getSessions]);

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

      /** 等翻页位变空闲；超时就按现状返回，绝不挂住。 */
      const waitIdle = (limitMs) =>
        new Promise((resolve) => {
          const started = Date.now();
          const tick = () => {
            if (readWindow().busy !== true || Date.now() - started >= limitMs) {
              resolve();
              return;
            }
            window.setTimeout(tick, 40);
          };
          window.setTimeout(tick, 40);
        });

      /**
       * 有界复查：宿主上一页还在飞时，no-op 的 loadThrough 不代表"到不了"。
       * 每 200ms 看一眼窗口，最多 3s，一旦前移/覆盖就立刻算成功。
       * @param seq - 目标 seq。
       * @param before - 发起加载前的窗口（整个复查期都以它为准比较）。
       * @returns `done` 或 `stalled`。
       */
      const recheckLoad = (seq, before) =>
        new Promise((resolve) => {
          const started = Date.now();
          const tick = () => {
            if (loadProgress(before, readWindow(), seq) !== 'stalled') {
              resolve('done');
              return;
            }
            if (Date.now() - started >= LOAD_RECHECK_TOTAL_MS) {
              resolve('stalled');
              return;
            }
            window.setTimeout(tick, LOAD_RECHECK_MS);
          };
          window.setTimeout(tick, LOAD_RECHECK_MS);
        });

      /**
       * 发补历史请求：一次尝试 + 宿主忙时的一次重试，再交给有界复查。
       * @param seq - 目标 seq。
       * @returns `done` 或 `stalled`。
       */
      const runLoad = (seq) => {
        const before = readWindow();
        let attempts = 0;
        const attempt = () => {
          attempts += 1;
          try {
            return Promise.resolve(typeof props.onLocate === 'function' ? props.onLocate(seq) : undefined).catch(
              () => undefined,
            );
          } catch (error) {
            // 同步抛出也算一次失败的尝试，不能让点击路径抛未捕获异常
            return Promise.resolve();
          }
        };
        const settle = () => planLoad(before, readWindow(), seq, readWindow().busy === true, attempts);
        return attempt()
          .then(() => {
            const verdict = settle();
            if (verdict !== 'retry') return verdict;
            // 宿主正在翻页：等它落地后照同一目标再要一次；观感上的"较慢"由 800ms 看门狗接管
            return waitIdle(LOAD_IDLE_WAIT_MS)
              .then(attempt)
              .then(settle);
          })
          .then((verdict) => (verdict === 'done' ? 'done' : recheckLoad(seq, before)))
          .catch(() => 'stalled');
      };

      /**
       * 补历史并复检。不自动触发：只有点行才会走到这里。
       * 800ms 没结果只恢复按钮可点 + 提示，真实加载继续，落地后覆盖提示。
       */
      const startLoad = (seq, options = {}) => {
        const current = loadRef.current;
        if (current.promise !== null) {
          // 已有一次加载在飞：同一个目标复用，不同目标排在它后面，不叠请求
          return current.seq === seq ? current.promise : current.promise.then(() => startLoad(seq));
        }
        setLoadState({ seq, status: 'loading' });
        let settled = false;
        const watchdog = window.setTimeout(() => {
          if (settled) return;
          setLoadState((state) =>
            state.seq === seq && state.status === 'loading' ? { seq, status: 'slow' } : state,
          );
        }, LOAD_WATCHDOG_MS);
        const promise = runLoad(seq).then((verdict) => {
          settled = true;
          window.clearTimeout(watchdog);
          if (loadRef.current.promise === promise) loadRef.current = { seq: null, promise: null };
          if (verdict === 'stalled') {
            // 窗口本身读不到时，"一点没动"不能怪宿主的加载范围，得说清是看不见窗口
            setLoadState({ seq, status: options.unverifiable === true ? 'no-window' : 'stalled' });
          } else {
            setLoadState({ seq, status: 'done' });
            // 补进来的历史要重新参与已渲染层检索，否则"加载并高亮"只剩滚动
            setReloadTick((tick) => tick + 1);
          }
          return verdict;
        });
        loadRef.current = { seq, promise };
        return promise;
      };

      /** 切到别的会话，并把当前查询词带过去。 */
      const openOtherSession = (targetId, term) => {
        // token 保证"连跳两次同词"时，先落地的那次不会删掉后写入的待查词
        const token = pendingRef.current + 1;
        pendingRef.current = token;
        try {
          window.sessionStorage.setItem(PENDING_KEY, JSON.stringify({ term, token }));
        } catch (error) {
          /* 带不上词也照常跳转 */
        }
        let opened = false;
        if (typeof props.onOpenSession === 'function') {
          try {
            opened = props.onOpenSession(targetId) === true;
          } catch (error) {
            opened = false;
          }
        }
        if (opened === false) setLoadState({ seq: null, status: 'nav-failed' });
        // 本实例通常不重挂载：本地直接沿用同一个词，pending 只给重挂载的实例兜底
        setQuery(term);
        setOpen(true);
        window.setTimeout(() => {
          try {
            const raw = window.sessionStorage.getItem(PENDING_KEY);
            if (raw === null) return;
            let stored = null;
            try {
              stored = JSON.parse(raw);
            } catch (error) {
              stored = null;
            }
            if (stored !== null && typeof stored === 'object' && stored.token === token) {
              window.sessionStorage.removeItem(PENDING_KEY);
            }
          } catch (error) {
            /* 清不掉也不影响使用 */
          }
        }, PENDING_TTL_MS);
      };

      const openSeq = (seq, snippet, ordinal) => {
        setActiveSeq(seq);
        // 记下点的那条长什么样，落地重跑后据此把视图落到它身上而不是整窗第一条
        targetSnippetRef.current = typeof snippet === 'string' && snippet !== '' ? snippet : null;
        targetSeqRef.current = seq;
        targetQueryRef.current = query;

        // 解析权威锚点：这条事件渲染在哪个 DOM 节点里。历史未补进来时节点还不存在，
        // anchor 为 null —— re-search 落地后会用同一个 resolveJumpTarget 再算一次。
        const resolved = resolveJumpTarget(seq);
        targetAnchorRef.current = resolved.anchor;
        targetOrdinalRef.current =
          resolved.anchor !== null
            ? resolved.ordinal
            : typeof ordinal === 'number' && Number.isFinite(ordinal)
              ? ordinal
              : null;

        const window = readWindow();
        const action = locateAction(seq, window);
        if (action === 'head') {
          setLoadState({ seq, status: 'head' });
          return;
        }
        if (action === 'load' || action === 'unknown') {
          // 窗口读不到（宿主的快照形状变化等）也要试一次：`loadThrough` 对
          // "已在窗口内"是幂等的，静默不动才是最糟的结果。
          if (action === 'unknown') console.info('dsh-quick-find: session window unreadable', { seq, window });
          startLoad(seq, { unverifiable: action === 'unknown' });
          return;
        }
        // 已在窗口内（或比窗口新 / 窗口未知）：不补历史，只重跑一次已渲染层检索
        setLoadState({ seq, status: 'idle' });
        setReloadTick((tick) => tick + 1);
      };

      const shown = local.total === 0 ? '' : t('position', { index: index + 1, total: local.total });
      const localHint =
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
      // 跨窗口定位的提示优先：此时本地多半"没有匹配"，那句会把"加载到 N 附近"讲糊涂
      const loadHint =
        loadState.status === 'stalled'
          ? t('load-stalled')
          : loadState.status === 'no-window'
            ? t('load-no-window')
            : loadState.status === 'head'
              ? t('load-head')
              : loadState.status === 'slow'
                ? t('load-slow')
                : loadState.status === 'nav-failed'
                  ? t('nav-failed')
                  : null;
      const hint = loadHint !== null ? loadHint : probe !== null ? probe : localHint;

      const style = {
        top: (geometry === null ? 64 : geometry.top) + 'px',
        right: (geometry === null ? 16 : geometry.right) + 'px',
        width: (geometry === null ? 420 : Math.max(360, geometry.width)) + 'px',
      };

      const snippetNode = (hit) => {
        const segments = segmentSnippet(hit.snippet, query, {
          wholeWord: prefs.wholeWord,
          regex: prefs.regex,
          caseSensitive: prefs.caseSensitive,
        });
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
        // 顺序按 VS Code 查找条：Aa → 整词 → 正则 → 其他
        const toggle = (key, label, extra = {}) =>
          h(
            'button',
            {
              type: 'button',
              key,
              className: 'dsh-find-toggle',
              'data-on': String(prefs[key] === true),
              'aria-pressed': String(prefs[key] === true),
              ...extra,
              onClick: () => refresh({ [key]: prefs[key] !== true }),
            },
            label,
          );
        // 正则态下整词被忽略：置灰不可点，但存储值原样保留，关掉正则即恢复
        const wholeWordIgnored = prefs.regex === true;
        return h(
          'div',
          { className: 'dsh-find-toggles', role: 'group', 'aria-label': t('prefs') },
          toggle('caseSensitive', 'Aa', { title: t('hint-case'), 'aria-label': t('hint-case') }),
          toggle('wholeWord', t('whole'), {
            title: wholeWordIgnored ? t('hint-whole-regex') : t('hint-whole'),
            'aria-label': t('hint-whole'),
            ...(wholeWordIgnored ? { disabled: true, 'aria-disabled': 'true', 'data-disabled': 'true' } : {}),
          }),
          toggle('regex', t('regex'), { title: t('hint-regex'), 'aria-label': t('hint-regex') }),
          toggle('includeTools', t('include-tools'), { title: t('hint-tools'), 'aria-label': t('hint-tools') }),
          toggle('autoGlobal', t('auto-global'), { title: t('hint-auto'), 'aria-label': t('hint-auto') }),
        );
      };

      // 已渲染层：只有一行分组标题 + 顶部计数，命中本身靠 CSS Highlighter 画
      const renderLocalSection = () =>
        h('div', { className: 'dsh-find-group', role: 'listitem', key: 'local' }, t('group-loaded') + ' · ' + String(local.total));

      const renderGlobalSection = () => {
        const viewWindow = readWindow();
        const rows = [];
        const note = (key, text) => h('div', { className: 'dsh-find-group', role: 'listitem', key }, text);
        // 全局层只会字面量匹配：正则开着时明确告诉用户，而不是发一个语义不同的请求
        if (prefs.regex === true) {
          rows.push(note('literal-only', t('global-literal-only')));
        } else if (events.status === 'loading' && events.hits.length === 0) {
          rows.push(note('loading', t('global-loading')));
        } else if (events.status === 'failed') {
          // 降级为一行提示：不展示原始错误，不影响已渲染层
          rows.push(note('failed', t('global-failed')));
        } else if (events.status === 'host-missing') {
          // 404：宿主端路由不存在，几乎总是"只刷新了窗口没重启进程"
          rows.push(note('host-missing', t('global-host-missing')));
        } else if (events.status === 'unsupported') {
          // 501：宿主没有 sessionQuery，升级才有，和"暂时不可用"分开说
          rows.push(note('unsupported', t('global-unsupported')));
        } else if (events.status === 'ready' && events.hits.length === 0) {
          rows.push(note('empty', t('global-empty')));
        } else {
          if (events.status === 'ready') {
            rows.push(note('summary', t('global-summary', { count: events.hits.length, ms: events.elapsedMs })));
          }
          const { inside, before, after, unknown } = splitByWindow(events.hits, viewWindow.from, viewWindow.to);
          const ordered = [...inside, ...after, ...before, ...unknown];
          for (const hit of ordered) {
            const action = locateAction(hit.seq, viewWindow);
            const loading = loadState.seq === hit.seq && loadState.status === 'loading';
            const label = loading
              ? t('load-loading')
              : action === 'load'
                ? t('go-load', { seq: hit.seq })
                : action === 'head'
                  ? t('load-at-head')
                  : null;
            rows.push(
              h(
                'button',
                {
                  type: 'button',
                  key: 'seq-' + hit.seq,
                  className: 'dsh-find-row',
                  role: 'listitem',
                  'data-active': String(activeSeq === hit.seq),
                  disabled: loading,
                  title: hit.role + ' · #' + hit.seq,
                  onClick: () => openSeq(hit.seq, hit.snippet, hit.ordinal),
                },
                h('span', { className: 'dsh-find-seq' }, '#' + hit.seq),
                snippetNode(hit),
                typeof hit.occurrences === 'number' && hit.occurrences > 1
                  ? h('span', { className: 'dsh-find-seq' }, t('occurrences', { count: hit.occurrences }))
                  : null,
                label === null ? null : h('span', { className: 'dsh-find-seq' }, label),
              ),
            );
          }
          if (events.hasMore) {
            rows.push(note('more', t('global-truncated', { count: events.hits.length })));
          }
        }
        // 正则态下这一层已暂停（`shouldSearchOthers` 不发请求）；
        // 说明只在历史层那一行给一次，这里不再重复一遍同样的文案
        if (prefs.regex !== true && others.length > 0) {
          rows.push(h('div', { className: 'dsh-find-group', role: 'listitem', key: 'other-title' }, t('group-other')));
          for (const item of others.slice(0, 10)) {
            rows.push(
              h(
                'button',
                {
                  type: 'button',
                  key: 'other-' + item.sessionId,
                  className: 'dsh-find-row',
                  role: 'listitem',
                  title: item.sessionId,
                  onClick: () => openOtherSession(item.sessionId, query),
                },
                h('span', { className: 'dsh-find-seq' }, t('other-session')),
                h('span', { className: 'dsh-find-snippet' }, typeof item.snippet === 'string' ? item.snippet : ''),
              ),
            );
          }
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

      // 同一按键既可能走宿主快捷键分发、也可能走下面的兜底监听，别开两次
      let lastOpenAt = 0;
      const openOnce = () => {
        const now = Date.now();
        if (now - lastOpenAt < 120) return;
        lastOpenAt = now;
        requestOpen();
      };

      const shortcuts = typeof ctx.get === 'function' ? ctx.get('shortcuts') : undefined;
      if (shortcuts !== undefined && shortcuts !== null && typeof shortcuts.register === 'function') {
        try {
          const defaults = {};
          for (const runtime of RUNTIMES) {
            // Web 端宿主要过 `isWebBindingAllowed` 白名单：⌘F 没有修饰键余量、必然被拒，
            // 所以 Web 用生态同款的 ⌘⌥F，桌面端仍吃 ⌘F。
            // Web/Linux 的白名单只认三个固定组合，KeyF 一律不合法，故不声明默认值
            // （声明了会让整个 register 抛错、连其他档位一起失效），留给用户在设置里自己录键。
            if (runtime === 'web:linux') continue;
            defaults[runtime] = runtime.startsWith('web:')
              ? { code: 'KeyF', modifiers: ['primary', 'alt'] }
              : { code: 'KeyF', modifiers: ['primary'] };
          }
          ctx.effect(
            () =>
              shortcuts.register({
                id: 'session.find',
                label: () => t('trigger'),
                aliases: ['find', 'search', '查找'],
                defaults,
                regions: ['page', 'editable', 'terminal'],
                // 弹窗打开时不抢键盘（宿主在 invoke/dispatch 里读 command.modals）
                modals: [],
                resolve: () => ({ status: 'handled', run: () => openOnce() }),
              }),
            'session-find: shortcut',
          );
        } catch (error) {
          // 注册失败只影响"设置里可发现、可改键"，⌘F 永远由下面的兜底监听保证
        }
      }

      // ⌘F 兜底：无条件装。注册的那条是 ⌘⌥F（Web）或 ⌘F（桌面），
      // 这里只认不带 alt/shift 的 ⌘F/Ctrl+F，所以改键改坏了也永远有一条能用；
      // 与宿主分发重复触发同一个按键时由 openOnce 去重。
      ctx.effect(() => {
        const onKeyDown = (event) => {
          if (event.defaultPrevented) return;
          if (!(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey) return;
          if (typeof event.key !== 'string' || event.key.toLowerCase() !== 'f') return;
          event.preventDefault();
          event.stopPropagation();
          openOnce();
        };
        document.addEventListener('keydown', onKeyDown, true);
        return () => document.removeEventListener('keydown', onKeyDown, true);
      }, 'session-find: keydown');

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

      // seq → DOM 锚点。uiConversation 的 chat view 里每个 node 带 `anchorSeq`
      // 锚点解析失败只在控制台留一条（每次最多 3 条），用来区分"服务没注册"
      // 和"快照形状变了"——路径 A 失效时的表现是"跳转退回老行为"，不打印无从判断。
      let anchorGapLogged = 0;
      const anchorGap = (seq, info) => {
        if (anchorGapLogged >= 3) return;
        anchorGapLogged += 1;
        console.info('dsh-quick-find: anchor gap', { seq, ...info });
      };

      // seq → DOM 锚点。uiConversation 的 chat view 里每个 node 带 `anchorSeq`
      // （事件序号）和 `key`；DOM 上同 key 的元素带 data-chat-node-key。取
      // anchorSeq 最大且 <= seq 的节点，就是渲染这条事件的那一块。
      // 这是"精确跳到某条命中"的权威地图——宿主累计下标在折叠渲染下不成立，
      // 片段文本在同一段输出重复几十次时也不成立，只有节点身份是 1:1 的。
      const resolveAnchor = (seq) => {
        try {
          if (typeof seq !== 'number' || !Number.isFinite(seq)) return null;
          const sessionId = readSessionId();
          if (sessionId === null) return null;
          const sessions = service('sessions');
          const uiConv = service('uiConversation');
          const binding = sessions?.binding?.(sessionId);
          const conv = uiConv?.binding?.(binding);
          const chat = conv?.snapshot?.getSnapshot?.()?.views?.get?.('chat');
          const nodes = chat?.nodes;
          const picked = pickAnchorNode(seq, nodes);
          if (picked === null) anchorGap(seq, { sessions: sessions !== undefined, uiConv: uiConv !== undefined, binding: binding !== undefined, conv: conv !== undefined, chat: chat !== undefined, nodes: nodes === undefined ? null : nodes.size });
          return picked;
        } catch (error) {
          anchorGap(seq, { error: String(error).slice(0, 120) });
          return null;
        }
      };

      // 给定锚点，返回落在它那个 DOM 节点里的 range 下标。
      // 用 closest('[data-chat-node-key]') 对齐 node.key —— 同一段输出里同一个
      // 片段重复几十次时，只有节点身份能把它们分组，文本和累计下标都不行。
      // 第一遍按 key 精确对齐（最内层节点）；一个都没对上时退回"锚点元素包含该
      // 文本节点"——pickAnchorNode 可能选中与首个子节点 anchorSeq 相同的外层包装
      // （turn-process），此时子节点 key 与锚点不同，但包含关系仍唯一，不会退化成
      // "整窗第一条"。
      const anchorRanges = (anchor, ranges) => {
        if (anchor === null || typeof anchor !== 'object' || typeof anchor.nodeKey !== 'string') return [];
        const elementOf = (range) => {
          const container = range.startContainer;
          if (container === null || container === undefined) return null;
          return container.nodeType === 1 ? container : container.parentElement ?? null;
        };
        const out = [];
        const misses = [];
        for (let i = 0; i < ranges.length; i += 1) {
          const el = elementOf(ranges[i]);
          const nodeEl = typeof el?.closest === 'function' ? el.closest('[data-chat-node-key]') : null;
          if (nodeEl !== null && nodeEl.dataset.chatNodeKey === anchor.nodeKey) out.push(i);
          else if (el !== null) misses.push([i, el]);
        }
        if (out.length > 0 || misses.length === 0) return out;
        const root = conversationScroller();
        if (root === null) return out;
        const holders = [];
        for (const el of root.querySelectorAll('[data-chat-node-key]')) {
          if (el.dataset.chatNodeKey === anchor.nodeKey) holders.push(el);
        }
        if (holders.length === 0) return out;
        for (const [index, el] of misses) {
          if (holders.some((holder) => holder.contains(el))) out.push(index);
        }
        return out;
      };

      // 点历史命中：把该 seq 之前的历史分页补进窗口（ISession.loadThrough），
      // 返回 promise，FindBar 在它落地后重跑一次已渲染层检索（否则"加载并高亮"只剩滚动）。
      // 任何失败都只留一条 info，不影响查找条。
      const onLocate = (seq) => {
        const sessionId = readSessionId();
        try {
          const sessions = getSessions();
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

      // 已加载窗口 + 是否正在翻页：FindBar 用它决定"能不能加载 / 加载有没有真的前进"。
      // 读不到就当窗口未知，此时不给"加载到 N 附近"，只给片段，绝不假装能加载。
      const readWindow = () => {
        const fallback = { from: null, to: null, hasMore: true, busy: false };
        try {
          const sessionId = readSessionId();
          if (sessionId === null) return fallback;
          const sessions = getSessions();
          const binding = sessions?.binding?.(sessionId);
          const window = windowFromSnapshot(binding?.eventSource?.getSnapshot?.());
          const state = binding?.session?.getSnapshot?.() ?? null;
          // 下界优先取 session.baseSeq：它是"当前窗口里最老那条"的权威来源，
          // 而且不依赖 eventSource 快照的具体形状（那边取不到时窗口会变成未知，
          // 点击就退化成静默 no-op —— 这是线上实际踩到的坑）。
          const session = binding?.session ?? null;
          const baseSeq = typeof session?.baseSeq === 'number' ? session.baseSeq : null;
          return {
            from: baseSeq === null ? window.from : baseSeq,
            to: window.to,
            hasMore: session?.hasMore === false ? false : window.hasMore,
            busy: session?.loadingOlder === true || state?.loadingOlder === true,
          };
        } catch (error) {
          return fallback;
        }
      };

      // 取客户端服务：先走 ctx.get（反射查找，不依赖 inject 声明），失败再读属性。
      // 本插件只声明了 inject: ['slots']，其他服务能不能用取决于宿主是否注册。
      // 用函数声明而非 const：这些服务在 apply 体内多处被调用，提升可避免 TDZ。
      function service(name) {
        try {
          const viaGet = typeof ctx.get === 'function' ? ctx.get(name) : undefined;
          if (viaGet !== undefined && viaGet !== null) return viaGet;
        } catch (error) {
          /* 反射查找失败就退回属性访问 */
        }
        try {
          return ctx[name] ?? undefined;
        } catch (error) {
          return undefined;
        }
      }

      function getSessions() {
        return service('sessions');
      }

      // 切到别的会话：优先用 ui-workspace 的导航（宿主自己也是这么跳的），
      // 拿不到再退回 sessions 上可能存在的 open/select；全失败就留在原地。
      // 返回值告诉查找条"跳转有没有发出去"，失败时要给一行提示而不是纯静默。
      const onOpenSession = (targetId) => {
        if (typeof targetId !== 'string' || targetId === '') return false;
        try {
          const workspace = service('uiWorkspace');
          if (typeof workspace?.openSession === 'function') {
            workspace.openSession(targetId);
            return true;
          }
          const sessions = getSessions();
          if (typeof sessions?.open === 'function') {
            sessions.open(targetId);
            return true;
          }
          if (typeof sessions?.select === 'function') {
            sessions.select(targetId);
            return true;
          }
        } catch (error) {
          /* 跳转失败只留在原会话 */
        }
        return false;
      };

      ctx.slots.inject('shell.overlay', () =>
        ctx.slots.register({ name: 'shell.overlay', id: 'session-find', order: 200 }, () =>
          h(FindBar, {
            t,
            resolveSessionId: readSessionId,
            onLocate,
            onOpenSession,
            readWindow,
            getSessions,
            resolveAnchor,
            anchorRanges,
          }),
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
      // 这四个都是宿主核心插件常驻提供的服务：slots 用于挂载，sessions/uiSession
      // 用于补历史与读窗口，uiConversation 用于把命中锚到 DOM 节点。
      // 不硬注入时 `ctx.get('uiConversation')` 在隔离上下文里可能拿不到，
      // 表现是"跳转永远落在窗口第一条"且没有任何报错——这是实测踩到的坑。
      inject: ['slots', 'sessions', 'uiSession', 'uiConversation'],
      apply,
      __test: {
        compileMatcher,
        foldCase,
        splitByWindow,
        windowFromSnapshot,
        pickAnchorNode,
        locateAction,
        loadProgress,
        planLoad,
        normalizePrefs,
        mergePrefs,
        segmentSnippet,
        globalDelay,
        globalFailureStatus,
        shouldSearchOthers,
      },
    };
  },
});
