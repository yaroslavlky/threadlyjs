import type { BrowserWindow } from './dom.js'
import type { ForwardName } from './forward.js'
import { windowCalls, windowFields } from './proxy/access.js'
import { domInterfaces } from './proxy/protocol.js'
import { createScriptNodes } from './script-nodes.js'

/** One trusted external script with explicit execution semantics. @experimental */
export interface BrowserScript {
  /** HTTPS URL, or same-origin URL on a local HTTP page. */
  src: URL
  /** Classic scripts require a classic worker. Modules work in either worker type. */
  type: 'classic' | 'module'
}

export interface ScriptOptions {
  /** Worker execution mode. Defaults to module. A factory must create a matching worker. */
  type?: BrowserScript['type']

  /** Trusted scripts to load in order. A bare URL inherits the worker type. Defaults to none. */
  scripts?: readonly (URL | BrowserScript)[]

  /**
   * Exact external classic script URLs allowed once each through virtual script elements.
   * Classic sessions only. Defaults to none. Native worker imports still follow browser policy.
   */
  dependencies?: readonly URL[]
}

// Keep the original setup@1 payload for module-only sessions.
export type ScriptPlan =
  | { type?: 'module'; scripts: string[] }
  | { type: 'classic'; scripts: { src: string; type: WorkerType }[]; dependencies: string[] }

// Snapshot canonical URLs before starting a worker or installing page hooks.
export function scriptPlan(options: ScriptOptions, page: URL): ScriptPlan {
  const { type = 'module', scripts = [], dependencies = [] } = options
  if (type !== 'module' && type !== 'classic') throw new TypeError('Invalid browser worker type')
  if (!Array.isArray(scripts) || !Array.isArray(dependencies)) {
    throw new TypeError('Expected arrays of scripts and dependencies')
  }
  if (type !== 'classic' && dependencies.length) {
    throw new TypeError('Script dependencies require a classic worker')
  }

  const urls = new Set<string>()

  function snapshot(source: URL) {
    if (!(source instanceof URL)) throw new TypeError('Expected a script URL')
    const url = new URL(source.href)
    const localHttp = url.protocol === 'http:' && url.origin === page.origin

    if (url.protocol !== 'https:' && !localHttp) {
      throw new TypeError('External scripts require HTTPS')
    }

    if (url.username || url.password) throw new TypeError('Script URLs cannot contain credentials')
    if (urls.has(url.href)) throw new TypeError('Duplicate script URL')

    urls.add(url.href)
    return url.href
  }

  const entries = Array.from(scripts, (source: URL | BrowserScript) => {
    if (source instanceof URL) return { src: snapshot(source), type }
    const { src, type: mode } = source
    if (mode !== 'module' && mode !== 'classic') throw new TypeError('Invalid script type')
    if (mode === 'classic' && type !== 'classic') throw new TypeError('Expected a classic worker')
    return { src: snapshot(src), type: mode }
  })

  if (type === 'module') return { scripts: entries.map(({ src }) => src) }
  return { type, scripts: entries, dependencies: Array.from(dependencies, snapshot) }
}

function installClassicGlobals(window: BrowserWindow) {
  for (const key of ['window', 'parent', 'top', 'frames']) {
    Object.defineProperty(globalThis, key, { value: globalThis })
  }
  Object.assign(globalThis, { dataLayer: window.dataLayer })

  for (const key of [
    ...windowFields,
    ...windowCalls,
    'MutationObserver',
    'ResizeObserver',
    'IntersectionObserver',
    'requestAnimationFrame',
    'cancelAnimationFrame',
  ]) {
    Object.defineProperty(globalThis, key, {
      configurable: true,
      get: () => Reflect.get(window, key),
    })
  }

  // Trackers may wrap their own worker network functions to observe requests.
  for (const key of ['fetch', 'XMLHttpRequest']) {
    Object.defineProperty(globalThis, key, {
      configurable: true,
      writable: true,
      value: Reflect.get(window, key),
    })
  }

  // Keep the worker's public message and failure channels available to trusted tags.
  for (const key of ['addEventListener', 'removeEventListener'] as const) {
    const native = globalThis[key]
    Object.defineProperty(globalThis, key, {
      configurable: true,
      writable: true,
      value: (type: string, ...args: unknown[]) => {
        if (
          ['message', 'messageerror', 'error', 'unhandledrejection', 'rejectionhandled'].includes(
            type,
          )
        ) {
          return Reflect.apply(native, globalThis, [type, ...args])
        }
        return Reflect.apply(window[key], window, [type, ...args])
      },
    })
  }
}

export async function loadScripts(window: BrowserWindow, plan: ScriptPlan): Promise<void> {
  if (!plan.scripts.length && plan.type !== 'classic') return

  if ('window' in globalThis || 'document' in globalThis) {
    throw new Error('Cannot replace existing browser globals')
  }

  const nodes = plan.type === 'classic' ? createScriptNodes(window, plan.dependencies) : undefined
  // This dedicated worker owns the proxy until termination, including a failed startup.
  if (nodes) {
    installClassicGlobals(window)
  } else {
    Object.defineProperties(globalThis, {
      window: { value: window },
      document: { value: window.document },
    })
  }

  for (const key of [...domInterfaces, 'Image']) {
    if (key in globalThis) continue

    const value: unknown = Reflect.get(window, key)
    if (value !== undefined) Object.defineProperty(globalThis, key, { value })
  }

  for (const script of plan.scripts) {
    if (typeof script !== 'string' && script.type === 'classic') {
      nodes!.run(script.src)
    } else {
      const url = typeof script === 'string' ? script : script.src
      await import(/* @vite-ignore */ url)
    }
  }
}

export function forwardCall(window: BrowserWindow, name: ForwardName, args: unknown[]): unknown {
  if (name === 'dataLayer.push') {
    return window.dataLayer.push(...args)
  }

  if (name !== 'gtag' && name !== 'ym') throw new TypeError('Unsupported forwarding name')

  const callback = window[name]
  if (typeof callback !== 'function') throw new TypeError('Missing worker callback ' + name)

  return callback.apply(window, args)
}
