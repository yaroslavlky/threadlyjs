export type { PoolOptions, RunOptions } from '@threadly/core'
export { capabilities, type WorkerSource } from '@threadly/runtime'
export {
  atomic,
  fixed,
  mutex,
  MutexPoisonedError,
  shared,
  watch,
  type Fixed,
  type FixedSchema,
  type Mutex,
  type Shared,
  type SharedJson,
} from '@threadly/memory'

export { actor, bindActor, type Remote } from './actor.js'
export * from './concurrency.js'
export { expose, register, taskSignal } from './register.js'
export {
  bindTask,
  entry,
  pool,
  shutdown,
  thread,
  type Entry,
  type Pool,
  type Task,
} from './thread.js'
