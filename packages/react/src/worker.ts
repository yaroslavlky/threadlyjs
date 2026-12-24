import { isField, type CaptureKind, type Fields, type MessageState } from './state/fields.js'

type Factory = (...captures: unknown[]) => (...args: unknown[]) => unknown

function writableFields(fields: Fields, sender?: BroadcastChannel) {
  const view = Object.create(null)
  for (const key of Object.keys(fields)) {
    Object.defineProperty(view, key, {
      enumerable: true,
      get: () => fields[key],
      set(value: unknown) {
        if (!isField(value)) throw new TypeError('Expected a JSON scalar field')
        fields[key] = value
        sender?.postMessage({ key, value })
      },
    })
  }
  return Object.preventExtensions(view)
}

function restore(kinds: CaptureKind[], values: unknown[], channels: BroadcastChannel[]) {
  return kinds.map((kind, index) => {
    const value = values[index]
    if (kind === 'copy') return value
    if (kind === 'shared') return writableFields(value as Fields)

    const { channel, fields } = value as MessageState
    const sender = new BroadcastChannel(channel)
    channels.push(sender)
    return writableFields(fields, sender)
  })
}

/** Adapt a compiler-generated hook callback to Threadly's task registry. @experimental */
export function hookTask(create: Factory) {
  return () =>
    async (kinds: CaptureKind[], ...values: unknown[]) => {
      const channels: BroadcastChannel[] = []
      try {
        const task = create(...restore(kinds, values, channels))
        return await task(...values.slice(kinds.length))
      } finally {
        for (const channel of channels) channel.close()
      }
    }
}

/** Build an actor that commits each successful reducer result in mailbox order. @experimental */
export function hookReducer(create: Factory) {
  return (kinds: CaptureKind[], ...values: unknown[]) => {
    // Reducer captures live until the dedicated worker terminates.
    const reduce = create(...restore(kinds, values, []))
    return class {
      state: unknown

      constructor(initial: unknown) {
        this.state = initial
      }

      async dispatch(action: unknown) {
        const next = await reduce(structuredClone(this.state), action)
        this.state = structuredClone(next)
        return this.state
      }
    }
  }
}
