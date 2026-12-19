import { useCallback, useRef, useState, type DependencyList } from 'react'
import { entry, pool, type Pool } from '@threadlyjs/core'
import { binding, useCommitEffect } from './binding.js'
import { encodeCaptures } from './shared.js'

/** State of the most recently submitted computation. @experimental */
export interface ThreadResult<T> {
  /** Last successful result, initially undefined. Retained while the next run is pending. */
  data: T | undefined
  /** True while the latest submission is outstanding. */
  pending: boolean
  /** Last failure, cleared at the start of the next run. */
  error: unknown
}

/** A callable worker task and the latest result visible to React. @experimental */
export interface ThreadTask<Args extends unknown[], T> extends ThreadResult<T> {
  /** Supersede the previous run. The promise rejects on cancellation or failure. */
  run(...args: Args): Promise<T>
}

/**
 * Run a compiler-extracted callback on demand. Only the latest run can update
 * the component. Superseding a call or unmounting requests cancellation.
 * Worker side effects already performed cannot be rolled back.
 *
 * @example
 * ```ts
 * const sort = useThread((numbers: number[]) => numbers.sort((a, b) => a - b))
 * // In an event handler
 * await sort.run([3, 1, 2])
 * ```
 * @experimental
 */
export function useThread<Args extends unknown[], Result>(
  task: (...args: Args) => Result,
): ThreadTask<Args, Awaited<Result>> {
  const target = binding(task)
  const latest = useRef(target)
  const [result, setResult] = useState<ThreadResult<Awaited<Result>>>({
    data: undefined,
    pending: false,
    error: undefined,
  })
  const workers = useRef<Pool | null>(null)
  const active = useRef<AbortController | null>(null)

  useCommitEffect(() => {
    latest.current = target
  })

  useCommitEffect(() => {
    const owner = pool({ size: 1 })
    workers.current = owner
    return () => {
      workers.current = null
      active.current?.abort()
      active.current = null
      void owner.close(0)
    }
  }, [])

  const run = useCallback((...args: Args) => {
    const owner = workers.current
    if (!owner) return Promise.reject(new Error('Thread hook is not mounted'))
    active.current?.abort()

    const request = new AbortController()
    active.current = request
    setResult((previous) => ({ ...previous, pending: true, error: undefined }))

    const target = latest.current
    const handler = entry<(...values: unknown[]) => Result>(target.source, target.key)
    const input = [...encodeCaptures(target.captures), ...args]
    const promise = owner.run(handler, input, { signal: request.signal })
    promise.then(
      (data) => {
        if (active.current !== request) return
        active.current = null
        setResult({ data, pending: false, error: undefined })
      },
      (error) => {
        if (active.current !== request) return
        active.current = null
        setResult((previous) => ({ ...previous, pending: false, error }))
      },
    )
    return promise
  }, [])

  return { ...result, run }
}

/**
 * Compute after mount and whenever a dependency changes by Object.is.
 * List captured props and state as identifiers in an inline dependency array.
 * Previous data remains visible during recomputation.
 *
 * @example
 * ```ts
 * const rows = useThreadMemo(() => data.filter(row => row.includes(query)), [data, query])
 * ```
 * @experimental
 */
export function useThreadMemo<Result>(
  compute: () => Result,
  dependencies: DependencyList,
): ThreadResult<Awaited<Result>> {
  const { run, ...result } = useThread(compute)
  useCommitEffect(() => {
    void run()
  }, dependencies)
  return result
}
