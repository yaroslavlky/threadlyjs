/** Stable codes for failures reported by the host scheduler and worker connection. */
export type ThreadlyErrorCode =
  | 'QUEUE_FULL'
  | 'POOL_CLOSED'
  | 'SHUTDOWN_TIMEOUT'
  | 'RECOVERY_EXHAUSTED'
  | 'WORKER_FAILED'
  | 'STARTUP_TIMEOUT'
  | 'INVALID_PROTOCOL'
  | 'UNKNOWN_TASK'
  | 'WORKER_BUSY'
  | 'WORKER_CLOSED'

/** A host scheduling or connection failure, distinct from a remote exception or an abort. */
export class ThreadlyError extends Error {
  /** Use code for branching. The message and optional cause provide diagnostic context. */
  constructor(
    readonly code: ThreadlyErrorCode,
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options)
    this.name = 'ThreadlyError'
  }
}
