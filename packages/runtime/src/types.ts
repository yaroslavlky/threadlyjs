export type WorkerSource = URL | (() => Worker)

export interface Capabilities {
  moduleWorkers: boolean
  transferables: boolean
  sharedMemory: boolean
  blocking: boolean
  asyncWait: boolean
  parallelism: number
}
