import type { BrowserWindow } from './dom.js'

const sessions = new WeakMap<object, ReturnType<typeof createScriptNodes>>()

export function scriptNodesFor(window: object) {
  return sessions.get(window)
}

// These nodes never cross the bridge. Only the exact external URLs granted by the page
// may load here. Native worker APIs and redirects are governed by the worker's CSP.
export function createScriptNodes(window: BrowserWindow, dependencies: string[]) {
  const allowed = new Set(dependencies)
  const { document } = window
  const load = (
    globalThis as typeof globalThis & { importScripts(...urls: string[]): void }
  ).importScripts.bind(globalThis)
  // Firefox accepts an empty importScripts() even in module workers. A malformed URL
  // cannot fetch anything. Only classic workers proceed as far as URL parsing.
  try {
    load('https://[')
  } catch (error) {
    if (!(error instanceof DOMException && error.name === 'SyntaxError')) {
      throw new TypeError('Expected a classic worker', { cause: error })
    }
  }

  class Script extends EventTarget {
    readonly tagName = 'SCRIPT'
    readonly nodeName = 'SCRIPT'
    readonly ownerDocument = document
    parentNode: object | null = null
    textContent = ''
    async = true
    onload: ((event: Event) => void) | null = null
    onerror: ((event: Event) => void) | null = null
    private attributes = new Map<string, string>()

    constructor() {
      super()
      this.addEventListener('load', (event) => this.onload?.(event))
      this.addEventListener('error', (event) => this.onerror?.(event))
    }

    get type() {
      return this.getAttribute('type') ?? ''
    }

    set type(value: string) {
      this.setAttribute('type', value)
    }

    get src() {
      const value = this.getAttribute('src')
      return value === null ? '' : new URL(value, document.baseURI).href
    }

    set src(value: string) {
      this.setAttribute('src', value)
    }

    getAttribute(key: string) {
      return this.attributes.get(key.toLowerCase()) ?? null
    }

    setAttribute(key: string, value: string) {
      this.attributes.set(key.toLowerCase(), String(value))
    }
  }

  let currentScript: Script | null = null
  const inserted = new WeakSet<Script>()
  const pending: { script: Script; src: string }[] = []

  function execute(script: Script, src: string) {
    currentScript = script
    try {
      load(src)
    } finally {
      currentScript = null
    }
  }

  function flush() {
    while (pending.length) {
      const { script, src } = pending.shift()!
      try {
        if (!allowed.delete(src)) throw new Error('Unapproved script dependency')
        execute(script, src)
      } catch {
        script.dispatchEvent(new Event('error'))
        continue
      }
      script.dispatchEvent(new Event('load'))
    }
  }

  const nodes = {
    get currentScript() {
      return currentScript
    },
    create: () => new Script(),
    owns: (value: unknown) => value instanceof Script,
    insert(value: unknown, parent: object) {
      if (!(value instanceof Script)) throw new TypeError('Expected a script')
      value.parentNode = parent
      if (inserted.has(value)) return value
      if (pending.length >= 64) throw new RangeError('Too many pending script elements')
      inserted.add(value)

      const javascript = /^(?:(?:text|application)\/javascript)?$/i.test(value.type)
      pending.push({ script: value, src: javascript ? value.src : '' })
      if (!currentScript && pending.length === 1) queueMicrotask(flush)
      return value
    },
    run(src: string) {
      const script = new Script()
      script.src = src
      script.parentNode = document.head
      inserted.add(script)
      execute(script, src)
      flush()
    },
  }

  sessions.set(window, nodes)
  return nodes
}
