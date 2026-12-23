// Access to the live page is for trusted code. Even getters can invoke custom element code.
const forbidden = new Set([
  '__proto__',
  'constructor',
  'prototype',
  '__defineGetter__',
  '__defineSetter__',
  '__lookupGetter__',
  '__lookupSetter__',
  'caller',
  'callee',
  'arguments',
  'eval',
  'Function',
  'call',
  'bind',
  'apply',
  'postMessage',
  'open',
  'close',
  'write',
  'writeln',
  'execCommand',
  'insertAdjacentHTML',
  'setHTMLUnsafe',
  'attachInternals',
  'contentWindow',
  'contentDocument',
  'getSVGDocument',
  'frames',
  'frameElement',
  'opener',
  'parent',
  'top',
  'cookieStore',
  'indexedDB',
  'caches',
  'serviceWorker',
  'customElements',
  'requestFullscreen',
  'exitFullscreen',
  'requestPointerLock',
  'requestStorageAccess',
  'clipboard',
  'mediaDevices',
  'wakeLock',
  'persist',
  'requestStorageAccessFor',
  'requestPictureInPicture',
  'exitPictureInPicture',
  'share',
  'addEventListener',
  'removeEventListener',
])

// Only calls known to be observational are permitted without a write grant.
const queries = new Set([
  'querySelector',
  'querySelectorAll',
  'getElementById',
  'getElementsByName',
  'getElementsByTagName',
  'getElementsByTagNameNS',
  'getElementsByClassName',
  'getAttribute',
  'getAttributeNS',
  'getAttributeNames',
  'getAttributeNode',
  'getAttributeNodeNS',
  'hasAttribute',
  'hasAttributeNS',
  'hasAttributes',
  'getBoundingClientRect',
  'getClientRects',
  'getBoxQuads',
  'getRootNode',
  'getAnimations',
  'getSelection',
  'getRangeAt',
  'getComputedStyle',
  'computedStyleMap',
  'getPropertyValue',
  'getPropertyPriority',
  'getNamedItem',
  'getNamedItemNS',
  'elementFromPoint',
  'elementsFromPoint',
  'caretPositionFromPoint',
  'hasFocus',
  'matches',
  'closest',
  'contains',
  'compareDocumentPosition',
  'isEqualNode',
  'isSameNode',
  'isDefaultNamespace',
  'lookupNamespaceURI',
  'lookupPrefix',
  'hasChildNodes',
  'item',
  'namedItem',
  'supports',
  'checkVisibility',
  'matchMedia',
  'now',
  'getEntries',
  'getEntriesByType',
  'getEntriesByName',
  'toString',
  'toJSON',
  'toArray',
  'includes',
  'indexOf',
  'at',
  'slice',
  'join',
])

export const windowCalls = new Set([
  'getComputedStyle',
  'matchMedia',
  'getSelection',
  'scroll',
  'scrollTo',
  'scrollBy',
])

export const windowFields = new Set([
  'document',
  'location',
  'navigator',
  'history',
  'performance',
  'screen',
  'sessionStorage',
  'localStorage',
  'innerWidth',
  'innerHeight',
  'devicePixelRatio',
])

// Keep ordinary data properties installed by page scripts out of the worker.
export function visibleWindowKey(view: Window, key: string) {
  if (windowCalls.has(key) || windowFields.has(key)) return true
  if (forbidden.has(key) || /^on[a-z]/i.test(key) || /^\d+$/.test(key)) return false

  const descriptor = Object.getOwnPropertyDescriptor(view, key)
  return descriptor?.get !== undefined || !descriptor
}

export function checkKey(key: string) {
  if (forbidden.has(key) || /^on[a-z]/i.test(key)) {
    throw new TypeError('Unsupported browser member: ' + key)
  }
}

export function checkCall(key: string, args: unknown[], writes: boolean, window: boolean) {
  if (!writes && !queries.has(key)) throw new Error('Browser writes are disabled')

  if (window && !windowCalls.has(key)) {
    throw new TypeError('Unsupported window method: ' + key)
  }

  if (key === 'setAttribute' || key === 'setAttributeNS' || key === 'toggleAttribute') {
    const name = args[key === 'setAttributeNS' ? 1 : 0]
    if (typeof name !== 'string' || /^(on|srcdoc$)/i.test(name)) {
      throw new TypeError('Unsupported browser attribute')
    }
  }

  if (key === 'createElement' || key === 'createElementNS') {
    const tag = args[key === 'createElementNS' ? 1 : 0]
    if (typeof tag !== 'string' || /(^|:)(script|iframe|object|embed)$/i.test(tag)) {
      throw new TypeError('Unsupported browser element')
    }
  }
}

export function checkWrite(key: string, writes: boolean) {
  if (!writes) throw new Error('Browser writes are disabled')

  if (['location', 'innerHTML', 'outerHTML', 'srcdoc', 'onLine'].includes(key)) {
    throw new TypeError('Unsupported browser write: ' + key)
  }
}
