/** 加载 client.js 并取出 __test 里的纯函数。 */

// client.js 是 ESM 单文件入口，import() 在同一进程内只求值一次；
// 若不缓存，同一测试文件里第二次调用会拿到 null 的 registered。
let cached = null;
let instance = 0;

/** 清空缓存，让下一次 loadClient() 重新求值一份干净的 client.js。 */
export function resetClient() {
  cached = null;
}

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
  // 带 instance 参数避开 ESM 模块缓存，resetClient() 之后才能真的拿到新实例。
  const url = new URL('../client.js', import.meta.url)
  url.searchParams.set('instance', String(instance))
  instance += 1
  await import(url.href)
  if (registered === null) throw new Error('client.js did not register a module')
  const mod = registered.factory((name) => {
    if (name === 'react') return React
    if (name === 'react-dom') return { createPortal: (node) => node }
    throw new Error('unexpected require: ' + name)
  })
  cached = mod.__test
  return cached
}