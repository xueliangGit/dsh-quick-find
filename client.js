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
    const ROUTE = '/api/dsh-quick-find/events';
    const PREF_KEY = 'dsh-quick-find.prefs';
    const WORD_CHAR = /[\p{L}\p{N}_]/u;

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

    function collectMatches(query) {
      const root = conversationScroller();
      if (root === null) return { status: 'no-session', ranges: [], truncated: false, total: 0 };
      const needle = query.toLocaleLowerCase();
      if (needle === '') return { status: 'idle', ranges: [], truncated: false, total: 0 };
      const ranges = [];
      let truncated = false;
      const nodes = collectTextNodes(root);
      for (const node of nodes) {
        const value = node.nodeValue;
        if (value === null) continue;
        const haystack = value.toLocaleLowerCase();
        let from = 0;
        const hits = [];
        while (from <= haystack.length) {
          const at = haystack.indexOf(needle, from);
          if (at < 0) break;
          hits.push(at);
          from = at + Math.max(needle.length, 1);
        }
        if (hits.length === 0) continue;
        if (!isReachable(node)) continue;
        for (const at of hits) {
          if (ranges.length >= MAX_MATCHES) {
            truncated = true;
            break;
          }
          const range = document.createRange();
          range.setStart(node, at);
          range.setEnd(node, at + needle.length);
          ranges.push(range);
        }
        if (truncated) break;
      }
      if (ranges.length === 0) {
        return { status: nodes.length === 0 ? 'empty' : 'none', ranges, truncated, total: 0 };
      }
      return { status: 'matches', ranges, truncated, total: ranges.length };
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

    function FindBar(props) {
      const t = props.t;
      const [open, setOpen] = React.useState(false);
      const [query, setQuery] = React.useState('');
      const [state, setState] = React.useState({ status: 'idle', total: 0, truncated: false });
      const [index, setIndex] = React.useState(0);
      const [geometry, setGeometry] = React.useState(null);

      const rangesRef = React.useRef([]);
      const indexRef = React.useRef(0);
      const inputRef = React.useRef(null);
      const scrollerRef = React.useRef(null);

      indexRef.current = index;

      React.useEffect(() => {
        const listener = () => setOpen(true);
        openListeners.add(listener);
        return () => {
          openListeners.delete(listener);
        };
      }, []);

      const close = React.useCallback(() => {
        setOpen(false);
        clearHighlights();
        rangesRef.current = [];
        setState({ status: 'idle', total: 0, truncated: false });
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
          const result = collectMatches(query);
          rangesRef.current = result.ranges;
          setState({ status: result.status, total: result.total, truncated: result.truncated });
          setIndex(0);
          paintHighlights(result.ranges, 0);
          if (result.ranges.length > 0) revealRange(result.ranges[0]);
        }, SEARCH_DELAY_MS);
        return () => {
          cancelled = true;
          window.clearTimeout(timer);
        };
      }, [open, query]);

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

      const shown = state.total === 0 ? '' : t('position', { index: index + 1, total: state.total });
      const hint =
        state.status === 'no-session'
          ? t('no-session')
          : state.status === 'empty'
            ? t('empty')
            : state.status === 'none'
              ? `${t('none')} · ${t('partial')}`
              : state.truncated
                ? t('partial')
                : null;

      const style = {
        top: (geometry === null ? 64 : geometry.top) + 'px',
        right: (geometry === null ? 16 : geometry.right) + 'px',
        width: (geometry === null ? 320 : geometry.width) + 'px',
      };

      const bar = h(
        'div',
        {
          className: 'dsh-find-root',
          role: 'search',
          'aria-label': t('trigger'),
          style,
          onPointerDown: (event) => event.stopPropagation(),
        },
        h('span', { 'aria-hidden': 'true', style: { display: 'grid', placeItems: 'center', color: 'var(--dsw-alias-label-tertiary)' } }, IconSearch),
        h('input', {
          ref: inputRef,
          className: 'dsh-find-input',
          type: 'text',
          value: query,
          placeholder: t('placeholder'),
          spellCheck: false,
          autoComplete: 'off',
          onChange: (event) => setQuery(event.target.value),
          onKeyDown: onInputKeyDown,
        }),
        h('span', { className: 'dsh-find-count' }, shown),
        h(
          'button',
          {
            type: 'button',
            className: 'dsh-find-button',
            title: t('previous'),
            'aria-label': t('previous'),
            disabled: state.total === 0,
            onClick: () => move(-1),
          },
          IconArrow('up'),
        ),
        h(
          'button',
          {
            type: 'button',
            className: 'dsh-find-button',
            title: t('next'),
            'aria-label': t('next'),
            disabled: state.total === 0,
            onClick: () => move(1),
          },
          IconArrow('down'),
        ),
        h(
          'button',
          {
            type: 'button',
            className: 'dsh-find-button',
            title: t('close'),
            'aria-label': t('close'),
            onClick: close,
          },
          IconClose,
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

      ctx.slots.inject('shell.overlay', () =>
        ctx.slots.register({ name: 'shell.overlay', id: 'session-find', order: 200 }, () => h(FindBar, { t })),
      );

      ctx.slots.inject('conversation.session.header.utilities', () =>
        ctx.slots.register(
          { name: 'conversation.session.header.utilities', id: 'session-find', order: 90, label: () => t('trigger') },
          () => h(FindTrigger, { t }),
        ),
      );
    }

    return {
      inject: ['slots'],
      apply,
      __test: { compileMatcher, foldCase, splitByWindow },
    };
  },
});