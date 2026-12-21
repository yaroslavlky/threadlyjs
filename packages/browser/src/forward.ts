/** Page entry points that can forward calls to a browser worker. @experimental */
export type ForwardName = 'gtag' | 'ym' | 'dataLayer.push'

type Send = (name: ForwardName, args: unknown[]) => void
type Forward = (name: ForwardName, args: unknown[], isCurrent: () => boolean) => void
type Restore = () => void

const forwardedLayers = new WeakSet<unknown[]>()

function snapshot(args: unknown[]) {
  // The standard gtag shim pushes its arguments object, which cannot be cloned directly.
  const values = args.map((item) =>
    Object.prototype.toString.call(item) === '[object Arguments]'
      ? Array.from(item as IArguments)
      : item,
  )

  return structuredClone(values)
}

function replace(target: object, key: string, value: unknown): Restore {
  const prior = Object.getOwnPropertyDescriptor(target, key)
  if (prior && !('value' in prior)) throw new TypeError('Cannot forward accessor ' + key)

  Object.defineProperty(target, key, {
    configurable: prior?.configurable ?? true,
    enumerable: prior?.enumerable ?? key !== 'push',
    writable: true,
    value,
  })

  return () => {
    // A tag manager may have taken ownership since installation.
    if (Object.getOwnPropertyDescriptor(target, key)?.value !== value) return

    const restored = prior
      ? Reflect.defineProperty(target, key, prior)
      : Reflect.deleteProperty(target, key)
    if (!restored) throw new TypeError('Cannot restore page hook ' + key)
  }
}

function forwardPush(page: Window, layer: unknown[], forward: Forward): Restore {
  const original = layer.push
  if (typeof original !== 'function' || forwardedLayers.has(layer)) {
    throw new TypeError('Cannot forward dataLayer.push')
  }

  function isCurrent() {
    return (
      Object.getOwnPropertyDescriptor(layer, 'push')?.value === push &&
      Reflect.get(page, 'dataLayer') === layer
    )
  }

  function push(this: unknown[], ...items: unknown[]) {
    const length = Reflect.apply(original, this, items)
    if (this === layer) forward('dataLayer.push', items, isCurrent)

    return length
  }

  const restore = replace(layer, 'push', push)
  forwardedLayers.add(layer)

  return () => {
    forwardedLayers.delete(layer)
    restore()
  }
}

/**
 * Install named page hooks and forward future calls with structured-cloned arguments.
 * Existing gtag and ym functions are never replaced. Array pushes keep their local
 * items and return value. Borrowed pushes and replaced hooks do not forward.
 * Calls to send are synchronous and can throw after a push.
 * The returned cleanup disables captured hooks and restores properties still owned
 * by this installation. A partial installation is rolled back on failure.
 * @experimental
 */
export function installForwarding(
  page: Window,
  names: readonly ForwardName[],
  send: Send,
): Restore {
  if (!Array.isArray(names) || new Set(names).size !== names.length) {
    throw new TypeError('Expected an array of unique forwarding names')
  }

  const restores: Restore[] = []
  let dispatch: Send | undefined = send

  function forward(name: ForwardName, args: unknown[], isCurrent: () => boolean) {
    if (!dispatch || !isCurrent()) return

    // Cloning can invoke getters that dispose the session or replace its page hook.
    const values = snapshot(args)
    if (isCurrent()) dispatch?.(name, values)
  }

  function cleanup() {
    if (!dispatch) return
    dispatch = undefined

    const errors: unknown[] = []

    for (const restore of restores.reverse()) {
      try {
        restore()
      } catch (error) {
        errors.push(error)
      }
    }

    restores.length = 0
    if (errors.length) throw new AggregateError(errors, 'Browser hook cleanup failed')
  }

  try {
    for (const name of names) {
      if (name === 'dataLayer.push') {
        const current: unknown = Reflect.get(page, 'dataLayer')
        if (current !== undefined && !Array.isArray(current)) {
          throw new TypeError('Expected dataLayer to be an array')
        }

        const layer = current ?? []
        if (layer !== current) restores.push(replace(page, 'dataLayer', layer))

        restores.push(forwardPush(page, layer, forward))
        continue
      }

      if (name !== 'gtag' && name !== 'ym') throw new TypeError('Unsupported forwarding name')
      if (Reflect.get(page, name) !== undefined) throw new TypeError(name + ' is already defined')

      const isCurrent = () => Object.getOwnPropertyDescriptor(page, name)?.value === hook
      const hook = (...args: unknown[]) => forward(name, args, isCurrent)

      restores.push(replace(page, name, hook))
    }
  } catch (error) {
    try {
      cleanup()
    } catch (rollback) {
      const message = 'Browser hook installation failed'
      throw new AggregateError([error, rollback], message, { cause: rollback })
    }

    throw error
  }

  return cleanup
}
