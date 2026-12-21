/** Page entry points that can forward calls to a browser worker. @experimental */
export type ForwardName = 'gtag' | 'ym' | 'dataLayer.push'

type Send = (name: ForwardName, args: unknown[]) => void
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

    if (prior) Reflect.defineProperty(target, key, prior)
    else Reflect.deleteProperty(target, key)
  }
}

function forwardPush(layer: unknown[], send: Send): Restore {
  const original = layer.push
  if (typeof original !== 'function' || forwardedLayers.has(layer)) {
    throw new TypeError('Cannot forward dataLayer.push')
  }

  const restore = replace(layer, 'push', function (this: unknown[], ...items: unknown[]) {
    const length = original.apply(this, items)
    send('dataLayer.push', items)

    return length
  })

  forwardedLayers.add(layer)

  return () => {
    forwardedLayers.delete(layer)
    restore()
  }
}

/**
 * Install named page hooks and forward future calls with structured-cloned arguments.
 * Existing gtag and ym functions are never replaced. Array pushes keep their local
 * items and return value. Calls to send are synchronous and can throw after a push.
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

  function forward(name: ForwardName, args: unknown[]) {
    dispatch?.(name, snapshot(args))
  }

  function cleanup() {
    if (!dispatch) return
    dispatch = undefined

    for (const restore of restores.reverse()) restore()
    restores.length = 0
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

        restores.push(forwardPush(layer, forward))
        continue
      }

      if (name !== 'gtag' && name !== 'ym') throw new TypeError('Unsupported forwarding name')
      if (Reflect.get(page, name) !== undefined) throw new TypeError(name + ' is already defined')

      restores.push(replace(page, name, (...args: unknown[]) => forward(name, args)))
    }
  } catch (error) {
    cleanup()
    throw error
  }

  return cleanup
}
