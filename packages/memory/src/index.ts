export { atomic } from './shared/atomic.js'
export type { Descriptor } from './shared/descriptor.js'
export { createRestorer, describe, restore, shared, watch, type Shared } from './shared/shared.js'

export { describeJson, restoreJson, type JsonDescriptor, type SharedJson } from './json/json.js'

export { describeFixed, fixed, restoreFixed, type FixedDescriptor } from './fixed/fixed.js'
export type { Fixed, FixedSchema } from './fixed/schema.js'

export {
  describeMutex,
  mutex,
  MutexPoisonedError,
  restoreMutex,
  type Mutex,
  type MutexDescriptor,
  type MutexRelease,
} from './synchronization/mutex.js'
