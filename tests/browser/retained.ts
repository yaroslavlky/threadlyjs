let retained: Document | undefined
let updates = 0

// WebKit can report slightly different timeOrigin values in the same worker.
export function recordUpdate() {
  return ++updates
}

export function remember(view: Document) {
  retained = view
}

export function readRetained() {
  if (!retained) throw new Error('Expected the same worker')

  return retained.title
}

export function hasDomGlobals() {
  return 'window' in globalThis || 'document' in globalThis
}
