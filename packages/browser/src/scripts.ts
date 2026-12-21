import type { BrowserWindow } from './dom.js'
import type { ForwardName } from './forward.js'
import { domInterfaces } from './proxy/protocol.js'

// Snapshot canonical URLs before starting a worker or installing page hooks.
export function scriptUrls(sources: readonly URL[], page: URL): string[] {
  if (!Array.isArray(sources)) throw new TypeError('Expected an array of script URLs')

  const urls = new Set<string>()

  for (const source of sources) {
    if (!(source instanceof URL)) throw new TypeError('Expected a script URL')

    const url = new URL(source.href)
    const localHttp = url.protocol === 'http:' && url.origin === page.origin

    if (url.protocol !== 'https:' && !localHttp) {
      throw new TypeError('External scripts require HTTPS')
    }

    if (url.username || url.password) throw new TypeError('Script URLs cannot contain credentials')
    if (urls.has(url.href)) throw new TypeError('Duplicate script URL')

    urls.add(url.href)
  }

  return [...urls]
}

export async function loadScripts(window: BrowserWindow, urls: string[]): Promise<void> {
  if (!urls.length) return

  if ('window' in globalThis || 'document' in globalThis) {
    throw new Error('Cannot replace existing browser globals')
  }

  // This dedicated worker owns the proxy until termination, including a failed startup.
  Object.defineProperties(globalThis, {
    window: { value: window },
    document: { value: window.document },
  })

  for (const key of [...domInterfaces, 'Image']) {
    if (key in globalThis) continue

    const value: unknown = Reflect.get(window, key)
    if (value !== undefined) Object.defineProperty(globalThis, key, { value })
  }

  for (const url of urls) {
    await import(/* @vite-ignore */ url)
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
