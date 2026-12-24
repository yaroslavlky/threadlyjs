import { useMemo, useState, useSyncExternalStore } from 'react'
import { shared, watch, type SharedHandle } from '@threadlyjs/core'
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

function sharedStore(fields: Fields) {
  const state = shared(fields, { capacity: 65536 })
  return {
    read: () => shared.snapshot(state),
    capture: () => state,
    watch: (changed: () => void) => watch(state, changed),
  }
}

type Capture = {
  kind: 'shared' | 'message'
  capture: () => unknown
}
const stores = new WeakMap<object, Capture>()

// Keep rendering on immutable snapshots. Only the worker gets the writable view.
export function encodeCaptures(captures: unknown[]) {
  const kinds: CaptureKind[] = []
  const values = captures.map((value) => {
    const store = value && typeof value === 'object' ? stores.get(value) : undefined
    kinds.push(store?.kind ?? 'copy')
    return store ? store.capture() : value
  })
  return [kinds, ...values]
}

function snapshotStore<T>(
  read: () => T,
  observe: (changed: () => void) => () => void,
  equal?: (previous: T, next: T) => boolean,
) {
  let current: T
  try {
    current = read()
  } catch (error) {
    // Before the first snapshot there is no previous value to render.
    if (
      !(error instanceof Error && error.name === 'BusyError') ||
      typeof requestAnimationFrame !== 'function'
    ) {
      throw error
    }
    throw new Promise((resolve) => requestAnimationFrame(resolve))
  }

  function subscribe(notify: () => void) {
    let frame: number | undefined
    let disposed = false

    function refresh() {
      frame = undefined
      if (disposed) return
      let next: T
      try {
        next = read()
      } catch (error) {
        if (!(error instanceof Error && error.name === 'BusyError')) throw error
        schedule()
        return
      }
      if (equal?.(current, next)) return
      current = next
      notify()
    }

    function schedule() {
      if (!disposed && frame === undefined) frame = requestAnimationFrame(refresh)
    }

    const stop = observe(schedule)
    // Catch a publication between render and subscription, including Strict Mode remounts.
    schedule()
    return () => {
      disposed = true
      stop()
      if (frame !== undefined) cancelAnimationFrame(frame)
    }
  }

  return { subscribe, getSnapshot: () => current }
}

function createStore<T extends Fields>(initial: T, mode: SharedStateOptions['mode']) {
  if (mode !== 'message' && mode !== 'shared') throw new TypeError('Unknown React state mode')
  const fields = copyFields(initial)
  const store = mode === 'message' ? messageStore(fields) : sharedStore(fields)
  const capture: Capture = { kind: mode, capture: store.capture }

  function snapshot() {
    const state = Object.freeze(store.read()) as Snapshot<T>
    stores.set(state, capture)
    return state
  }

  const snapshots = snapshotStore(snapshot, store.watch, (current, next) =>
    Object.keys(next).every((key) => Object.is(current[key], next[key])),
  )
  const connect = 'connect' in store ? store.connect : undefined
  return { ...snapshots, mode, connect }
}

/**
 * Render a private snapshot of a live shared object. Updates are coalesced by animation frame.
 * A busy first read suspends until the next frame. Subsequent reads retain the previous snapshot
 * while a writer holds the lock. Unmount before closing the root.
 * @example
 * ```ts
 * const snapshot = useSharedSnapshot(state)
 * ```
 * @experimental
 */
export function useSharedSnapshot<T extends object>(state: SharedHandle<T>): Readonly<T> {
  const store = useMemo(
    () =>
      snapshotStore(
        () => shared.snapshot(state),
        (changed) => watch(state, changed),
      ),
    [state],
  )
  return useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot)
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
