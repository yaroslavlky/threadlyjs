import { GraphScope } from '@threadlyjs/memory'
import { Connection } from '@threadlyjs/scheduler'
import { cloneMessage, createTransport, type WorkerSource } from '@threadlyjs/runtime'
import { requiredCodec, pack, unpackResult, visitGraphs } from '../worker/codec.js'
import type { Callable, Entry } from '../tasks/entry.js'
import { reserved, type Constructor } from './handler.js'

const mailboxLimit = 64
const shutdownTimeoutMs = 5_000

type MethodName<T, K extends keyof T> = T[K] extends Callable ? K & string : never

type RemoteMethod<T, K extends keyof T> = T[K] extends (...args: infer Args) => infer Result
  ? (...args: Args) => Promise<Awaited<Result>>
  : never

/** Asynchronous methods of a single worker-owned instance. Only registered methods are callable. @experimental */
export type Remote<T> = {
  readonly [K in keyof T as MethodName<T, K>]: RemoteMethod<T, K>
} & {
  /** Stop taking calls and drain the mailbox. Force closure after five seconds. */
  dispose(): Promise<void>
}

/**
 * Construct one instance in a dedicated worker. Calls run in submission order.
 * The mailbox accepts up to 64 calls including the active call. Worker loss
 * invalidates the handle. Inline classes require the compiler.
 * @experimental
 *
 * @example
 * ```ts
 * class Counter {
 *   #value = 0
 *   next() { return ++this.#value }
 * }
 *
 * const counter = await actor(Counter)
 * try {
 *   await counter.next()
 * } finally {
 *   await counter.dispose()
 * }
 * ```
 */
export function actor<C extends Constructor>(
  target: C | Entry<C>,
  ...args: ConstructorParameters<C>
): Promise<Remote<InstanceType<C>>> {
  if (typeof target === 'function') {
    throw new TypeError(
      'Inline actor() requires the Threadly compiler. Use entry() for a registered class.',
    )
  }
  return bindActor(target.source, target.key, [], ...args) as Promise<Remote<InstanceType<C>>>
}

function parseActorMethods(names: unknown) {
  if (!Array.isArray(names)) throw new TypeError('Missing actor manifest')

  const methods = new Set<string>()
  for (const name of names) {
    if (typeof name !== 'string' || reserved.has(name) || methods.has(name)) {
      throw new TypeError('Invalid actor manifest')
    }
    methods.add(name)
  }
  return methods
}

/** Compiler binding for a worker-owned actor. Worker loss invalidates the handle. @experimental */
export async function bindActor(
  source: WorkerSource,
  key: string,
  captures: unknown[],
  ...args: unknown[]
) {
  // The actor can retain constructor and method arguments through disposal.
  const graphs = new GraphScope()
  const values = pack([...captures, ...args])
  let dispatched = false
  let workerError: Error | undefined
  let request
  let port: ReturnType<typeof createTransport>
  try {
    visitGraphs(values, graphs.reserve)
    request = cloneMessage({ count: captures.length, values })
    port = createTransport(source)
  } catch (error) {
    graphs.release('cancelled')
    throw error
  }

  const connection = new Connection(port, (error) => {
    workerError = error
    void close(error).catch(() => {
      /* dispose() observes the termination failure. */
    })
  })

  async function close(reason?: Error) {
    try {
      await connection.close(reason)
      const exit = port.joinsOnTerminate ? 'terminated' : 'lost'
      graphs.release(dispatched ? exit : 'cancelled')
    } catch (error) {
      graphs.release('lost')
      throw error
    }
  }
  const registryKey = 'actor:' + key
  let methods: Set<string>
  try {
    methods = parseActorMethods(
      await connection.run(
        registryKey,
        request,
        [],
        false,
        {
          dispatched() {
            dispatched = true
          },
          settled() {},
        },
        requiredCodec(values),
      ),
    )
  } catch (error) {
    await close()
    throw error
  }

  let pendingCalls = 0
  let mailboxTail = Promise.resolve()
  let closing: Promise<void> | undefined

  function dispose() {
    if (!closing) {
      const deadline = setTimeout(
        () =>
          void close(new Error('Actor shutdown timed out')).catch(() => {
            // The same shutdown is awaited by the mailbox drain below.
          }),
        shutdownTimeoutMs,
      )
      closing = mailboxTail
        .then(async () => {
          try {
            if (graphs.hasParticipants && !workerError) {
              await connection.run(registryKey, { revokeGraphs: true })
              graphs.release('settled')
            }
          } finally {
            await close()
          }
        })
        .finally(() => clearTimeout(deadline))
    }
    return closing
  }

  async function invoke(method: string, values: unknown[]) {
    if (workerError) throw workerError
    if (closing) throw new Error('Actor disposed')
    if (pendingCalls >= mailboxLimit) throw new Error('Actor mailbox is full')

    const input = pack(values)
    connection.requireCodec(requiredCodec(input))
    const args = graphs.admit((reserve) => {
      visitGraphs(input, reserve)
      return cloneMessage(input)
    })

    pendingCalls++
    const call = mailboxTail.then(async () => {
      const result = await connection.run(registryKey, { method, args })
      return graphs.decode(() => unpackResult(result, input))
    })
    const release = () => {
      pendingCalls--
    }
    mailboxTail = call.then(release, release)

    return call
  }

  return new Proxy(Object.freeze(Object.create(null) as object), {
    get(_, key) {
      if (key === 'dispose') return dispose
      if (typeof key === 'string' && methods.has(key)) {
        return (...values: unknown[]) => invoke(key, values)
      }
    },
  })
}
