type WorkerFactory = typeof globalThis extends { Worker: new (...args: never[]) => infer Instance }
  ? () => Instance
  : never

/** A worker module URL, or a zero-argument worker factory in a browser build. */
export type WorkerSource = URL | WorkerFactory

/** Host features available in the current execution context. */
export interface Capabilities {
  /** The host can create module workers. Individual URLs may still be blocked. */
  moduleWorkers: boolean
  /** The transport supports moving transferable buffers. */
  transferables: boolean
  /** SharedArrayBuffer is available and the host meets known isolation requirements. */
  sharedMemory: boolean
  /** This context permits blocking atomic waits. Never block a browser main thread. */
  blocking: boolean
  /** Atomics.waitAsync is available for nonblocking waits. */
  asyncWait: boolean
  /** Host concurrency hint used to size a default pool. */
  parallelism: number
}
