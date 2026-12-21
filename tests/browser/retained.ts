let retained: Document | undefined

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
