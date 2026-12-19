import { useCallback, useRef, useState } from 'react'
import { bindActor, type Remote } from '@threadlyjs/core'
import { binding, useCommitEffect } from './binding.js'
import { encodeCaptures } from './shared.js'

/** Resolve with the committed state or reject if the worker could not apply the action. @experimental */
export type ThreadDispatch<State, Action> = (action: Action) => Promise<State>

/**
 * Keep reducer state in one dedicated worker, opened on the first dispatch.
 * Actions run in submission order. A failed action rejects its promise and leaves
 * the previous state intact. Unmounting drains the actor and ignores late replies.
 *
 * @example
 * ```ts
 * const [count, add] = useThreadReducer((n: number, by: number) => n + by, 0)
 * ```
 * @experimental
 */
export function useThreadReducer<State, Action>(
  reducer: (state: State, action: Action) => State | Promise<State>,
  initial: State,
): [State, ThreadDispatch<State, Action>] {
  type Handle = Remote<{ dispatch(action: Action): State }>
  const [target] = useState(() => binding(reducer))
  const [state, setState] = useState(() => initial)
  const mounted = useRef(false)
  const actor = useRef<Promise<Handle> | null>(null)

  useCommitEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      const current = actor.current
      actor.current = null
      if (current) {
        void current.then(
          (handle) => handle.dispose(),
          () => {},
        )
      }
    }
  }, [])

  const dispatch = useCallback(async (action: Action) => {
    if (!mounted.current) throw new Error('Reducer is not mounted')
    // The actor may still be starting. Snapshot the action before the first await.
    const input = structuredClone(action)
    actor.current ??= bindActor(
      target.source,
      target.key,
      encodeCaptures(target.captures),
      initial,
    ) as Promise<Handle>
    const current = actor.current
    const handle = await current
    if (actor.current !== current) throw new Error('Reducer is not mounted')

    const next = await handle.dispatch(input)
    if (actor.current === current) setState(() => next)
    return next
  }, [])

  return [state, dispatch]
}
