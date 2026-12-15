/** 加载 client.js 并取出 __test 里的纯函数。 */

// client.js 是 ESM 单文件入口，import() 在同一进程内只求值一次；
// 若不缓存，同一测试文件里第二次调用会拿到 null 的 registered。
let cached = null;

export async function loadClient() {
  if (cached !== null) return cached;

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
  cached = mod.__test
  return cached
}