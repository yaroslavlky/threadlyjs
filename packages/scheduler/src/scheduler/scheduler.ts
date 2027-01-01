import type { FrameAdapter } from '../rpc/frames.js'
import { Connection } from '../rpc/connection.js'
import { ThreadlyError } from '../errors.js'
import type { Transport } from '../transport.js'
import { Queue } from './queue.js'
import { canPostDirectly, snapshot, validateTransfer } from './snapshot.js'

const cancellationGraceMs = 50
const shutdownTimeoutMs = 5_000
const maxTimerDelayMs = 2 ** 31 - 1
const maxRecoveryFailures = 3
const recoveryBaseDelayMs = 10

/** Controls cancellation, deadlines and ownership for a single submission. */
export interface RunOptions {
  /**
   * Use a fresh worker for this submission and retire it on completion.
   * The default permits reuse. A batch shares one worker across all its calls.
   * Isolation does not revoke shared memory or undo external side effects.
   */
  isolation?: 'dedicated'
  /** Abort queued or active work. A running handler may still produce side effects. */
  signal?: AbortSignal
  /**
   * Deadline in milliseconds from submission, including cloning and queue time.
   * Omit to run without a deadline.
   */
  timeoutMs?: number
  /**
   * Distinct, reachable ArrayBuffers to move; empty by default. Ordinary
   * transfers detach at submission, even when queued. Jobs requiring a codec
   * snapshot at submission but detach immediately before posting to a compatible
   * worker. Rejection before detachment leaves originals attached; cancellation
   * or a failed post cannot undo detachment.
   */
  transfer?: ArrayBuffer[]
}

/** Limits on worker resources and waiting tasks for one pool. */
export interface PoolOptions {
  /**
   * Maximum worker count, from 1 to 1,024. Defaults to the parallelism hint minus one,
   * clamped to the range 1–4.
   */
  size?: number
  /**
   * Waiting places beyond the worker count. Defaults to twice the pool size. Use 0 to disable queueing.
   */
  maxQueue?: number
  /**
   * Milliseconds before retiring an idle worker.
   * @defaultValue 1000
   */
  idleMs?: number
  /** Milliseconds allowed for each worker to announce its registry. Defaults to 10,000. */
  startupTimeoutMs?: number
  /** Post one extra call when both allow reuse and have no signal or deadline. Defaults to false. */
  pipeline?: boolean
  /** Try reusable binary frames on compatible workers. Defaults to native messages. @experimental */
  sharedFrames?: boolean
}

/** Point-in-time scheduler counts. Sampling does not start or retain workers. */
export interface PoolStats {
  /** Assigned calls, including startup, cooperative cancellation and any posted lookahead. */
  readonly active: number
  /** Jobs waiting for a slot. */
  readonly queued: number
  /** Open worker connections, including idle workers and startup. */
  readonly workers: number
  /** Slots awaiting termination or recovery backoff. */
  readonly retiring: number
}

/** An optional resource lease owned by the scheduler from submission through worker cleanup. */
export interface JobLease {
  /**
   * Take ownership of resources in a successful response before the
   * lease is released. Honor the signal during asynchronous acceptance. The
   * scheduler retains the lease until acceptance settles, including on cancellation.
   */
  accept?(result: unknown, signal: AbortSignal): void | Promise<void>
  /**
   * Synchronously release or quarantine resources. Called once per submission:
   * `cancelled` if never posted, `settled` on a valid response (including handler
   * errors), `terminated` on proven exit, or `lost` if exit is unconfirmed.
   */
  release(reason: 'cancelled' | 'settled' | 'terminated' | 'lost'): void
}

type Job<S> = {
  dedicated: boolean
  pipeline: boolean
  source: S
  key: string
  input: unknown
  transfer: ArrayBuffer[]
  codec?: string
  beforePost?: () => void
  result: PromiseWithResolvers<unknown>
  lease?: JobLease
  accepting?: AbortController
  leaseState?: 'dispatched' | 'settled'
  cancelled?: true
  cancellationTimer?: ReturnType<typeof setTimeout>
  cleanup: () => void
}

type Slot<S> = {
  source?: S
  connection?: Connection
  joinsOnTerminate?: true
  jobs: Job<S>[]
  idle?: ReturnType<typeof setTimeout>
  retiring?: Promise<void>
  failures: number
}

function releaseLease(lease: JobLease | undefined, reason: Parameters<JobLease['release']>[0]) {
  try {
    lease?.release(reason)
  } catch (error) {
    return { error }
  }
}

function releaseJob<S>(job: Job<S>, termination?: 'terminated' | 'lost') {
  const lease = job.lease
  if (!lease || (job.leaseState === 'dispatched' && !termination)) return

  const reason = termination ?? (job.leaseState === 'settled' ? 'settled' : 'cancelled')
  delete job.lease
  const failure = releaseLease(lease, reason)
  if (failure) job.result.reject(failure.error)
}

function isAvailable<S>(slot: Slot<S>) {
  return !slot.jobs.length && !slot.retiring
}

function validateLimit(value: number, min: number, max: number, name: string) {
  if (!Number.isSafeInteger(value) || value < min || value > max) {
    throw new RangeError('Invalid ' + name)
  }
  return value
}

function timeoutError() {
  return new DOMException('Task timed out', 'TimeoutError')
}

function shutdownTimeoutError() {
  return new ThreadlyError('SHUTDOWN_TIMEOUT', 'Pool shutdown timed out')
}

/**
 * Schedules requests in FIFO order across a bounded set of workers.
 * Workers can be reused for the same source. Dispatched calls are never replayed.
 */
export class Scheduler<S> {
  private slots: Slot<S>[] = []
  private queue = new Queue<Job<S>>()
  private pipeline: boolean
  private pendingSnapshots = 0
  private capacity: number
  private size: number
  private idleMs: number
  private sharedFrames: boolean
  private startupTimeoutMs: number
  private closing?: PromiseWithResolvers<void>
  private drainDeadline?: number
  private drainTimer?: ReturnType<typeof setTimeout>
  private shutdownPhase?: 'cancelling' | 'finishing'

  /**
   * @param spawn - Open a new transport for a source when a slot needs a worker.
   * @param parallelism - Host concurrency hint used to choose the default pool size.
   * @param options - Capacity and idle timeout for this scheduler.
   */
  constructor(
    private spawn: (source: S) => Transport,
    parallelism: number,
    options: PoolOptions = {},
    private readonly adapters: {
      frameAdapter?: FrameAdapter
      clone?: Parameters<typeof snapshot>[2]
    } = {},
  ) {
    if (options.sharedFrames !== undefined && typeof options.sharedFrames !== 'boolean') {
      throw new TypeError('Expected a boolean sharedFrames option')
    }
    this.sharedFrames = options.sharedFrames ?? false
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

    if (options.pipeline !== undefined && typeof options.pipeline !== 'boolean') {
      throw new TypeError('Expected a boolean pipeline option')
    }
    this.pipeline = options.pipeline ?? false
    this.capacity = this.size + maxQueue
    this.idleMs = validateLimit(options.idleMs ?? 1000, 0, maxTimerDelayMs, 'idle timeout')
    this.startupTimeoutMs = validateLimit(
      options.startupTimeoutMs ?? 10_000,
      1,
      maxTimerDelayMs,
      'worker startup timeout',
    )
  }

  /** Read the current slot and queue counts without retaining job payloads. */
  stats(): PoolStats {
    let active = 0
    let workers = 0
    let retiring = 0
    for (const slot of this.slots) {
      active += slot.jobs.length
      if (slot.connection) workers++
      if (slot.retiring) retiring++
    }
    return { active, queued: this.queue.length, workers, retiring }
  }

  /**
   * Snapshot the input and queue one call to the named handler.
   * Rejects if the scheduler is closing or full. A cancelled worker has 50 ms
   * to finish after a successful stop request before it is retired.
   * An optional lease is taken even if admission fails. Its release may occur
   * after the caller's promise rejects on cancellation or connection failure.
   */
  async run(
    source: S,
    key: string,
    input: unknown,
    options?: RunOptions,
    lease?: JobLease,
    codec?: string,
  ): Promise<unknown> {
    try {
      return this.submit(source, key, input, options, lease, codec)
    } catch (error) {
      releaseLease(lease, 'cancelled')
      throw error
    }
  }

  private submit(
    source: S,
    key: string,
    input: unknown,
    { isolation, signal, timeoutMs, transfer = [] }: RunOptions = {},
    lease?: JobLease,
    codec?: string,
  ) {
    if (this.closing) {
      throw new ThreadlyError('POOL_CLOSED', 'Pool is closed')
    }

    signal?.throwIfAborted()
    if (timeoutMs !== undefined) {
      validateLimit(timeoutMs, 1, maxTimerDelayMs, 'task timeout')
    }

    if (isolation !== undefined && isolation !== 'dedicated') {
      throw new TypeError('Invalid task isolation')
    }

    const dedicated = isolation === 'dedicated'
    const canShare = !dedicated && !signal && timeoutMs === undefined

    let occupied = 0
    for (const slot of this.slots) occupied += slot.jobs.length || Number(!!slot.retiring)
    if (occupied + this.queue.length + this.pendingSnapshots >= this.capacity) {
      throw new ThreadlyError('QUEUE_FULL', 'Worker queue is full')
    }

    const deadline = timeoutMs === undefined ? undefined : performance.now() + timeoutMs

    // structuredClone may invoke a user getter that submits or closes this pool.
    this.pendingSnapshots++
    let payload: Pick<Job<S>, 'input' | 'transfer' | 'beforePost'>
    let direct: Slot<S> | undefined
    try {
      // An idle, ready connection posts before run() returns. Recheck availability
      // after inspection because user objects may re-enter the scheduler.
      if (canShare && !transfer.length && !this.queue.length) {
        const idle = this.slots.find((slot) => slot.source === source && isAvailable(slot))
        if (
          idle?.connection?.isReady &&
          canPostDirectly(input) &&
          isAvailable(idle) &&
          idle.source === source &&
          idle.connection?.isReady &&
          !this.queue.length
        ) {
          direct = idle
        }
      }
      if (codec && transfer.length) {
        // Snapshot now, but retain caller ownership until the peer confirms the codec.
        const originals = [...transfer]
        validateTransfer(input, originals)
        const clone =
          this.adapters.clone ??
          ((value, buffers = []) => structuredClone(value, { transfer: buffers }))
        payload = {
          ...clone({ input, transfer: originals }),
          beforePost: () => {
            clone(null, originals)
          },
        }
      } else {
        payload = direct ? { input, transfer: [] } : snapshot(input, transfer, this.adapters.clone)
      }
    } finally {
      this.pendingSnapshots--
    }

    if (this.closing) {
      throw new ThreadlyError('POOL_CLOSED', 'Pool is closed')
    }

    signal?.throwIfAborted()
    if (deadline !== undefined && performance.now() >= deadline) throw timeoutError()

    const result = Promise.withResolvers<unknown>()
    let timer: ReturnType<typeof setTimeout> | undefined
    const job: Job<S> = {
      dedicated,
      pipeline: this.pipeline && canShare,
      source,
      key,
      ...payload,
      ...(deadline !== undefined && {
        beforePost() {
          // A worker can become ready before the elapsed deadline's timer runs.
          if (performance.now() >= deadline) throw timeoutError()
          payload.beforePost?.()
        },
      }),
      ...(codec && { codec }),
      result,
      ...(lease && { lease }),
      cleanup() {
        clearTimeout(timer)
        signal?.removeEventListener('abort', abort)
      },
    }

    const abort = () => this.cancel(job, signal?.reason)
    signal?.addEventListener('abort', abort, { once: true })
    if (deadline !== undefined) {
      const timeout = () => this.cancel(job, timeoutError())
      timer = setTimeout(timeout, Math.max(0, Math.ceil(deadline - performance.now())))
    }

    if (direct) {
      this.assign(direct, job)
    } else {
      this.queue.push(job)
      this.dispatchQueuedJobs()
    }
    return result.promise
  }

  private cancel(job: Job<S>, reason: unknown, forceTermination = false) {
    job.cancelled = true
    if (job.accepting) {
      // Only local decoding is outstanding. The worker may already be running its next call.
      job.accepting.abort(reason)
      job.cleanup()
      job.result.reject(reason)
      return
    }
    const queued = this.queue.delete(job)
    if (!queued) {
      const slot = this.slots.find((candidate) => candidate.jobs.includes(job))
      if (!slot) return

      if (!forceTermination && slot.connection?.requestStop()) {
        // Keep this slot occupied until the handler settles or its worker is retired.
        job.cancellationTimer = setTimeout(
          () => this.cancel(job, reason, true),
          cancellationGraceMs,
        )
      } else {
        clearTimeout(job.cancellationTimer)
        void this.retire(slot)
        slot.jobs.splice(slot.jobs.indexOf(job), 1)
      }
    }

    job.cleanup()
    job.result.reject(reason)
    if (queued) releaseJob(job)
    this.dispatchQueuedJobs()
  }

  private assign(slot: Slot<S>, job: Job<S>) {
    clearTimeout(slot.idle)
    slot.jobs.push(job)
    void this.execute(slot, job)
  }

  private dispatchQueuedJobs() {
    if (this.shutdownPhase === 'finishing') return
    if (!this.shutdownPhase && this.drainExpired()) {
      this.cancelDrain()
      return
    }

    while (!this.shutdownPhase && this.queue.length) {
      const next = this.queue.first!
      const preferred = this.slots.find((slot) => {
        if (!isAvailable(slot)) return false
        return next.dedicated ? !slot.connection : slot.source === next.source
      })
      let slot = preferred ?? this.slots.find(isAvailable)
      if (!slot && this.slots.length < this.size) {
        slot = { failures: 0, jobs: [] }
        this.slots.push(slot)
      }
      if (!slot && next.pipeline) {
        slot = this.slots.find(
          (candidate) =>
            candidate.source === next.source &&
            candidate.jobs.length === 1 &&
            candidate.jobs[0]?.pipeline &&
            candidate.connection?.canPipeline,
        )
      }
      if (!slot) return

      this.queue.delete(next)
      this.assign(slot, next)
    }

    if (this.closing && !this.queue.length && this.slots.every((slot) => !slot.jobs.length)) {
      this.finishShutdown(this.closing)
    }
  }

  private drainExpired() {
    return this.drainDeadline !== undefined && performance.now() >= this.drainDeadline
  }

  private cancelDrain() {
    if (this.shutdownPhase) return
    this.shutdownPhase = 'cancelling'
    // Custom transport setup can reenter close(). Let it install the connection before retiring it.
    queueMicrotask(() => {
      const error = shutdownTimeoutError()
      for (const job of [...this.queue]) {
        this.cancel(job, error)
      }
      for (const slot of this.slots) {
        for (const job of [...slot.jobs]) {
          this.cancel(job, error, true)
        }
      }
      // A cancelled async decoder still occupies its slot until it releases the lease.
      this.dispatchQueuedJobs()
    })
  }

  private finishShutdown(closing: PromiseWithResolvers<void>) {
    if (this.shutdownPhase === 'finishing') return
    this.shutdownPhase = 'finishing'
    clearTimeout(this.drainTimer)
    void Promise.all(this.slots.map((slot) => this.retire(slot))).then(
      () => closing.resolve(),
      closing.reject,
    )
  }

  private async execute(slot: Slot<S>, job: Job<S>) {
    let value: unknown
    let failure: { error: unknown } | undefined

    try {
      if (slot.connection && (job.dedicated || slot.source !== job.source)) {
        await this.retire(slot)
      }

      if (!slot.jobs.includes(job)) {
        releaseJob(job)
        return
      }

      if (!slot.connection) {
        if (slot.source !== job.source) slot.failures = 0
        slot.source = job.source
        const transport = this.spawn(job.source)
        if (transport.joinsOnTerminate === true) slot.joinsOnTerminate = true
        slot.connection = new Connection(
          transport,
          () => {
            slot.failures++
            void this.retire(slot)
          },
          this.startupTimeoutMs,
          {
            sharedFrames: this.sharedFrames,
            ...(this.adapters.frameAdapter && { frameAdapter: this.adapters.frameAdapter }),
          },
        )
      }

      const lifecycle = job.lease && {
        dispatched() {
          job.leaseState ??= 'dispatched'
        },
        settled() {
          job.leaseState = 'settled'
        },
      }
      value = await slot.connection.run(
        job.key,
        job.input,
        job.transfer,
        slot.jobs.length > 1,
        lifecycle,
        job.codec,
        () => {
          // A worker can finish starting before the drain timer callback runs.
          if (this.drainExpired()) throw shutdownTimeoutError()
          job.beforePost?.()
        },
      )
      slot.failures = 0
    } catch (error) {
      if (!slot.connection && !slot.retiring && slot.jobs.includes(job)) {
        slot.failures++
        void this.retire(slot)
      }
      failure = { error }
    }

    if (!failure && !job.cancelled && job.lease?.accept) {
      job.accepting = new AbortController()
      try {
        await job.lease.accept(value, job.accepting.signal)
      } catch (error) {
        failure = { error }
      } finally {
        delete job.accepting
      }
    }

    // Forced cancellation has removed the job. Retirement still owns any posted lease.
    if (!slot.jobs.includes(job)) {
      releaseJob(job)
      return
    }

    clearTimeout(job.cancellationTimer)
    job.cleanup()
    slot.jobs.splice(slot.jobs.indexOf(job), 1)

    if (slot.connection && !slot.jobs.length) {
      if (job.dedicated) {
        // With maxQueue: 0 the next submission needs this slot as soon as the caller resumes.
        try {
          await this.retire(slot)
        } catch (error) {
          failure ??= { error }
        }
      } else {
        slot.idle = setTimeout(() => void this.retire(slot), this.idleMs)
      }
    }

    if (failure) job.result.reject(failure.error)
    releaseJob(job)
    if (!failure) job.result.resolve(value)

    this.dispatchQueuedJobs()
  }

  private retire(slot: Slot<S>) {
    if (slot.retiring) return slot.retiring

    clearTimeout(slot.idle)
    // Keep leases for this connection even after cancellation removes their jobs.
    const jobs = slot.connection ? slot.jobs.filter((job) => job.lease) : []
    const releaseDispatched = (reason: 'terminated' | 'lost') => {
      for (const job of jobs) {
        if (job.leaseState === 'dispatched') releaseJob(job, reason)
      }
    }
    const joinsOnTerminate = slot.joinsOnTerminate
    const closed = slot.connection?.close()
    const source = slot.source
    delete slot.connection
    delete slot.joinsOnTerminate
    // Keep the source only while a failure streak can affect the next attempt.
    if (!slot.failures) delete slot.source

    slot.retiring = Promise.resolve(closed)
      .then(
        async () => {
          releaseDispatched(joinsOnTerminate ? 'terminated' : 'lost')
          if (slot.failures >= maxRecoveryFailures) {
            const error = new ThreadlyError(
              'RECOVERY_EXHAUSTED',
              'Worker recovery budget exhausted',
            )
            for (const job of [...this.queue]) {
              if (job.source !== source || !this.queue.delete(job)) continue
              job.cleanup()
              job.result.reject(error)
              releaseJob(job)
            }
            slot.failures = 0
            delete slot.source
          } else if (slot.failures && !this.closing) {
            await new Promise((resolve) =>
              setTimeout(resolve, recoveryBaseDelayMs * 2 ** slot.failures),
            )
          }
        },
        (error) => {
          releaseDispatched('lost')
          throw error
        },
      )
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

  /**
   * Stop admission and drain accepted work. After the timeout, cancel remaining
   * calls and wait for worker termination and any local result decoding to
   * release its lease. The drain timeout defaults to 5,000 ms. Repeated calls
   * return the same promise.
   */
  close(timeoutMs = shutdownTimeoutMs): Promise<void> {
    if (this.closing) return this.closing.promise

    validateLimit(timeoutMs, 0, maxTimerDelayMs, 'shutdown timeout')
    this.closing = Promise.withResolvers<void>()
    this.drainDeadline = performance.now() + timeoutMs
    this.drainTimer = setTimeout(() => this.cancelDrain(), timeoutMs)

    this.dispatchQueuedJobs()
    return this.closing.promise
  }
}
