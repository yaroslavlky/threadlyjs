import { useEffect, useLayoutEffect } from 'react'
import type { WorkerSource } from '@threadlyjs/core'

export const useCommitEffect = typeof window === 'undefined' ? useEffect : useLayoutEffect

interface Binding {
  source: WorkerSource
  key: string
  captures: unknown[]
}

export function binding(target: unknown): Binding {
  if (
    !target ||
    typeof target !== 'object' ||
    !('source' in target) ||
    !('key' in target) ||
    !('captures' in target) ||
    !Array.isArray(target.captures)
  ) {
    throw new TypeError(
      'Worker hooks require the Threadly compiler. Use a named import from @threadlyjs/react and an inline callback.',
    )
  }
  return target as Binding
}
