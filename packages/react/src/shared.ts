import { useState, useSyncExternalStore } from 'react'
import { shared, type SharedJson } from '@threadlyjs/core'
import { useCommitEffect } from './binding.js'
import { copyFields, type CaptureKind, type Field, type Fields } from './state/fields.js'
import { messageStore } from './state/messages.js'

/** Select how a worker publishes changes to a React snapshot. @experimental */
export interface SharedStateOptions {
  /** Defaults to shared memory. Use `message` for one-way updates without isolation. Fixed per mount. */
  mode?: 'shared' | 'message'
}

type Widen<T> = T extends number
  ? number
  : T extends boolean
    ? boolean
    : T extends string
      ? string
      : null
type Snapshot<T> = { -readonly [K in keyof T]: Widen<T[K]> }

type Capture = SharedJson<Fields> | ReturnType<typeof messageStore>
const stores = new WeakMap<object, Capture>()

// Keep rendering on immutable snapshots. Only the worker gets the writable view.
export function encodeCaptures(captures: unknown[]) {
  const kinds: CaptureKind[] = []
  const values = captures.map((value) => {
    const store = value && typeof value === 'object' ? stores.get(value) : undefined
    if (!store) {
      kinds.push('copy')
      return value
    }
    if ('capture' in store) {
      kinds.push('message')
      return store.capture()
    }
    kinds.push('shared')
    return store
  })
  return [kinds, ...values]
}

function createStore<T extends Fields>(initial: T, mode: SharedStateOptions['mode']) {
  if (mode !== 'message' && mode !== 'shared') throw new TypeError('Unknown React state mode')
  const fields = copyFields(initial)
  const store = mode === 'message' ? messageStore(fields) : shared.json(fields)

  function snapshot() {
    const state = Object.freeze(store.read()) as Snapshot<T>
    stores.set(state, store)
    return state
  }

  let current = snapshot()
  const getSnapshot = () => current

  function subscribe(notify: () => void) {
    let frame: number | undefined
    let disposed = false

    function refresh() {
      frame = undefined
      if (disposed) return
      let next: Snapshot<T>
      try {
        next = snapshot()
      } catch (error) {
        // A busy writer can invalidate all four read attempts.
        if (
          !(error instanceof Error) ||
          error.message !== 'UTF-8 field changed during consecutive reads'
        ) {
          throw error
        }
        schedule()
        return
      }
      if (Object.keys(next).every((key) => Object.is(current[key], next[key]))) return
      current = next
      notify()
    }

    function schedule() {
      if (disposed || frame !== undefined) return
      frame = requestAnimationFrame(refresh)
    }

    const stop = store.watch(schedule)
    // Catch a publication between render and subscription, including Strict Mode remounts.
    refresh()
    return () => {
      disposed = true
      stop()
      if (frame !== undefined) cancelAnimationFrame(frame)
    }
  }

  const connect = 'connect' in store ? store.connect : undefined
  return { getSnapshot, subscribe, mode, connect }
}

/**
 * Subscribe to a small record of JSON scalar fields. React reads a frozen snapshot.
 * Capture the returned object in a worker hook to assign fields there. Shared mode
 * requires browser isolation. Message mode gives each task or actor a copy and
 * sends field changes asynchronously. React batches updates by animation frame.
 *
 * @example
 * ```ts
 * const state = useSharedState({ progress: 0, done: false })
 * const job = useThread(() => { state.done = true })
 * ```
 * @experimental
 */
export function useSharedState<T extends Fields>(
  initial: T,
  { mode = 'shared' }: SharedStateOptions = {},
): Snapshot<T> {
  const [store] = useState(() => createStore(initial, mode))
  if (mode !== store.mode) throw new Error('Remount to change React state mode')
  useCommitEffect(() => store.connect?.(), [store])
  return useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot)
}

/**
 * Subscribe to a single field named `value`. Assign it inside an extracted hook.
 * The initial value is used once per mount.
 * @example
 * ```ts
 * const progress = useSharedValue(0, { mode: 'message' })
 * const finish = useThread(() => { progress.value = 100 })
 * ```
 * @experimental
 */
export function useSharedValue<T extends Field>(
  initial: T,
  options?: SharedStateOptions,
): { value: Widen<T> } {
  return useSharedState({ value: initial }, options)
}
