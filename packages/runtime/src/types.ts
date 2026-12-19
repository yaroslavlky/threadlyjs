type WorkerFactory = typeof globalThis extends { Worker: new (...args: never[]) => infer Instance }
  ? () => Instance
  : never

export type WorkerSource = URL | WorkerFactory

export interface Capabilities {
  moduleWorkers: boolean
  transferables: boolean
  sharedMemory: boolean
  blocking: boolean
  asyncWait: boolean
  parallelism: number
}
