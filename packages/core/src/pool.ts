import { Connection } from './rpc.js'
import type { Transport } from './transport.js'

export interface RunOptions {
  signal?: AbortSignal
  timeoutMs?: number
  transfer?: ArrayBuffer[]
}

export interface PoolOptions {
  size?: number
  maxQueue?: number
  idleMs?: number
}

type Job<S> = {
  source: S
  key: string
  input: unknown
  transfer: ArrayBuffer[]
  result: PromiseWithResolvers<unknown>
  cancellationTimer?: ReturnType<typeof setTimeout>
  cleanup: () => void
}

type Slot<S> = {
  source?: S
  connection?: Connection
  job?: Job<S>
  idle?: ReturnType<typeof setTimeout>
  retiring?: Promise<void>
  failures: number
}

function validateLimit(value: number, min: number, max: number, name: string) {
  if (!Number.isSafeInteger(value) || value < min || value > max) {
    throw new RangeError('Invalid ' + name)
  }
  return value
}

// Validate before transfer. A buffer moved into an accepted queue entry cannot be returned on cancellation.
function snapshot(input: unknown, transfer: ArrayBuffer[]) {
  if (transfer.length === 0) return { input: structuredClone(input), transfer: [] }

  const missing = new Set(transfer)
  if (
    missing.size !== transfer.length ||
    transfer.some((buffer) => !(buffer instanceof ArrayBuffer))
  ) {
    throw new TypeError('Expected unique ArrayBuffers')
  }

  const seen = new Set<object>()

  function visit(value: unknown) {
    if (!value || typeof value !== 'object' || seen.has(value)) return
    seen.add(value)

    if (value instanceof ArrayBuffer) {
      missing.delete(value)
    } else if (ArrayBuffer.isView(value)) {
      visit(value.buffer)
    } else if (value instanceof Map) {
      Map.prototype.forEach.call(value, (item: unknown, key: unknown) => {
        visit(key)
        visit(item)
      })
    } else if (value instanceof Set) {
      Set.prototype.forEach.call(value, visit)
    } else if (value instanceof Error) {
      const cause = Object.getOwnPropertyDescriptor(value, 'cause')
      if (cause && 'value' in cause) visit(cause.value)
    } else if (
      Array.isArray(value) ||
      (!(Symbol.toStringTag in value) &&
        Object.prototype.toString.call(value) === '[object Object]')
    ) {
      // Structured clone drops extra fields on built-ins such as Date and RegExp.
      for (const key of Object.keys(value)) {
        const prop = Object.getOwnPropertyDescriptor(value, key)
        if (!prop || !('value' in prop)) {
          throw new TypeError('Transfer payload must use data properties')
        }
        visit(prop.value)
      }
    }
  }

  visit(input)
  if (missing.size) throw new TypeError('Unreachable transferable buffer')

  return structuredClone({ input, transfer }, { transfer })
}

export class Scheduler<S> {
  private slots: Slot<S>[] = []
  private queue: Job<S>[] = []
  private pendingSnapshots = 0
  private capacity: number
  private size: number
  private idleMs: number
  private closing?: PromiseWithResolvers<void>
  private deadline?: ReturnType<typeof setTimeout>
  private shuttingDown = false

  constructor(
    private spawn: (source: S) => Transport,
    parallelism: number,
    options: PoolOptions = {},
  ) {
    this.size = validateLimit(
      options.size ?? Math.max(1, Math.min(4, parallelism - 1)),
      1,
      1024,
      'pool size',
    )

    const maxQueue = validateLimit(
      options.maxQueue ?? 2 * this.size,
      0,
      Number.MAX_SAFE_INTEGER - this.size,
      'queue limit',
    )

    this.capacity = this.size + maxQueue
    this.idleMs = validateLimit(options.idleMs ?? 1000, 0, 0x7fffffff, 'idle timeout')
  }

  async run(
    source: S,
    key: string,
    input: unknown,
    { signal, timeoutMs, transfer = [] }: RunOptions = {},
  ): Promise<unknown> {
    if (this.closing) {
      throw new Error('Pool is closed')
    }

    signal?.throwIfAborted()
    if (timeoutMs !== undefined) {
      validateLimit(timeoutMs, 1, 0x7fffffff, 'task timeout')
    }

    const occupied = this.slots.filter((slot) => slot.job || slot.retiring).length
    if (occupied + this.queue.length + this.pendingSnapshots >= this.capacity) {
      throw new Error('Worker queue is full')
    }

    const started = Date.now()

    // structuredClone may invoke a user getter that submits or closes this pool.
    this.pendingSnapshots++
    let payload
    try {
      payload = snapshot(input, transfer)
    } finally {
      this.pendingSnapshots--
    }

    if (this.closing) {
      throw new Error('Pool is closed')
    }

    signal?.throwIfAborted()
    if (timeoutMs !== undefined && Date.now() - started >= timeoutMs) {
      throw new DOMException('Task timed out', 'TimeoutError')
    }

    const result = Promise.withResolvers<unknown>()
    let timer: ReturnType<typeof setTimeout> | undefined
    const job: Job<S> = {
      source,
      key,
      ...payload,
      result,
      cleanup() {
        clearTimeout(timer)
        signal?.removeEventListener('abort', abort)
      },
    }

    const abort = () => this.cancel(job, signal?.reason)
    signal?.addEventListener('abort', abort, { once: true })
    if (timeoutMs !== undefined) {
      const timeout = () => this.cancel(job, new DOMException('Task timed out', 'TimeoutError'))
      timer = setTimeout(timeout, Math.max(0, timeoutMs - (Date.now() - started)))
    }

    this.queue.push(job)
    this.dispatchQueuedJobs()
    return result.promise
  }

  private cancel(job: Job<S>, reason: unknown, force = false) {
    const queued = this.queue.indexOf(job)
    if (queued !== -1) {
      this.queue.splice(queued, 1)
    } else {
      const slot = this.slots.find((candidate) => candidate.job === job)
      if (!slot) return

      if (!force && slot.connection?.requestStop()) {
        // Keep this slot occupied until the handler settles or its worker is retired.
        job.cancellationTimer = setTimeout(() => this.cancel(job, reason, true), 50)
      } else {
        clearTimeout(job.cancellationTimer)
        delete slot.job
        void this.retire(slot)
      }
    }

    job.cleanup()
    job.result.reject(reason)
    this.dispatchQueuedJobs()
  }

  private dispatchQueuedJobs() {
    while (this.queue.length) {
      const next = this.queue[0]!
      let slot = this.slots.find(
        (slot) => !slot.job && !slot.retiring && slot.source === next.source,
      )
      if (!slot) slot = this.slots.find((slot) => !slot.job && !slot.retiring)
      if (!slot) {
        if (this.slots.length >= this.size) return
        slot = { failures: 0 }
        this.slots.push(slot)
      }

      clearTimeout(slot.idle)
      slot.job = this.queue.shift()!
      void this.execute(slot, slot.job)
    }

    if (this.closing && !this.shuttingDown && this.slots.every((slot) => !slot.job)) {
      this.finishShutdown(this.closing)
    }
  }

  private finishShutdown(closing: PromiseWithResolvers<void>) {
    this.shuttingDown = true
    clearTimeout(this.deadline)
    void Promise.all(this.slots.map((slot) => this.retire(slot))).then(
      () => closing.resolve(),
      closing.reject,
    )
  }

  private async execute(slot: Slot<S>, job: Job<S>) {
    try {
      if (slot.connection && slot.source !== job.source) await this.retire(slot)
      if (slot.job !== job) return

      if (!slot.connection) {
        slot.source = job.source
        slot.connection = new Connection(this.spawn(job.source), () => {
          slot.failures++
          void this.retire(slot)
        })
      }

      const result = await slot.connection.run(job.key, job.input, job.transfer)
      slot.failures = 0
      job.result.resolve(result)
    } catch (error) {
      if (!slot.connection && !slot.retiring && slot.job === job) {
        slot.failures++
        void this.retire(slot)
      }
      job.result.reject(error)
    } finally {
      if (slot.job === job) {
        clearTimeout(job.cancellationTimer)
        job.cleanup()
        delete slot.job
        if (slot.connection) slot.idle = setTimeout(() => void this.retire(slot), this.idleMs)
        this.dispatchQueuedJobs()
      }
    }
  }

  private retire(slot: Slot<S>) {
    if (slot.retiring) return slot.retiring

    clearTimeout(slot.idle)
    const closed = slot.connection?.close()
    const source = slot.source
    delete slot.connection
    delete slot.source

    slot.retiring = Promise.resolve(closed)
      .then(async () => {
        if (slot.failures >= 3) {
          const error = new Error('Worker recovery budget exhausted')
          for (const job of this.queue.filter((job) => job.source === source)) {
            this.queue.splice(this.queue.indexOf(job), 1)
            job.cleanup()
            job.result.reject(error)
          }
          slot.failures = 0
        } else if (slot.failures && !this.closing) {
          await new Promise((resolve) => setTimeout(resolve, 10 * 2 ** slot.failures))
        }
      })
      .finally(() => {
        delete slot.retiring
        this.dispatchQueuedJobs()
      })

    // A failed termination must be observed even when triggered by idle expiry.
    slot.retiring.catch((error) => {
      if (!this.closing) this.close(0).catch(() => {})
      this.closing?.reject(error)
    })

    return slot.retiring
  }

  close(timeoutMs = 5000): Promise<void> {
    if (this.closing) return this.closing.promise

    validateLimit(timeoutMs, 0, 0x7fffffff, 'shutdown timeout')
    this.closing = Promise.withResolvers<void>()

    this.deadline = setTimeout(() => {
      const error = new Error('Pool shutdown timed out')
      for (const job of [...this.queue]) {
        this.cancel(job, error)
      }

      for (const slot of this.slots) {
        if (slot.job) {
          this.cancel(slot.job, error, true)
        }
      }
    }, timeoutMs)

    this.dispatchQueuedJobs()
    return this.closing.promise
  }
}
