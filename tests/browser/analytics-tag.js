const { window, document, self, Node, Document } = globalThis

if (window.document !== document) throw new Error('Unexpected document')
if (!(document instanceof Document) || !(document.body instanceof Node)) {
  throw new Error('Missing SDK document interfaces')
}

if (document.currentScript !== null) throw new Error('Unexpected current script in a module')
if (typeof document.all !== 'undefined') throw new Error('Unexpected legacy document.all')

// Keep listening after the handshake so any leaked RPC or event frame changes the call log.
await new Promise((resolve) => {
  self.addEventListener('message', ({ data }) => {
    if (data === 'host:hello') resolve()
    else window.dataLayer.push(['unexpected message'])
  })

  self.postMessage('sdk:ready')
})

if (window.self !== window || window.top !== window || window.parent !== window) {
  throw new Error('Expected an isolated browsing context')
}

if (window.history.length < 1) throw new Error('Missing page history')

const hints = window.navigator.userAgentData
if (Boolean(hints) !== Boolean(globalThis.navigator.userAgentData)) {
  throw new Error('Unexpected client hints capability')
}
if (hints) await hints.getHighEntropyValues([])

if (window.pageOnly !== undefined) throw new Error('Unexpected page global')
window.pageOnly = { initialized: true }
if (!window.pageOnly.initialized) throw new Error('Expected a worker-owned global')

const root = document.documentElement
if (root !== document.querySelector('html')) throw new Error('Unstable root element')
if (root.getAttribute('data-tag') !== 'local') throw new Error('Missing tag attribute')
if (root.getAttribute('data-missing') !== null) throw new Error('Unexpected attribute')

const scripts = Array.from(document.scripts)
const marker = document.querySelector('#analytics-marker')
if (!marker || scripts.at(-1) !== marker) {
  throw new Error('Expected a script snapshot with the same script reference')
}

if (!window.isFinite(window.performance.now())) throw new Error('Missing page clock')
if (window.performance.timing.navigationStart <= 0) throw new Error('Missing navigation start')

await new Promise((resolve) => {
  const id = window.setInterval(() => {
    window.clearInterval(id)
    window.setTimeout(resolve, 0)
  }, 0)
})

window.ym = (...args) => window.dataLayer.push(['ym', ...args])
window.gtag = (...args) => {
  if (args[1] === 'close') {
    self.postMessage('sdk:close')

    const current = Array.from(document.scripts)
    if (scripts.at(-1) !== marker || current.includes(marker) || current[0] !== scripts[0]) {
      throw new Error('Expected a fresh script snapshot after removal')
    }
  }

  window.dataLayer.push(['gtag', ...args])
}

window.localStorage.setItem('visitor', window.sessionStorage.getItem('session'))
document.cookie = 'visit=recorded; SameSite=Lax'

function track(event) {
  window.dataLayer.push([event.currentTarget, event.type, event.cancelable])
  document.removeEventListener('click', track)
}

document.addEventListener('click', track)
window.addEventListener('click', track)
