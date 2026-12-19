import { waitForWord } from './wait.js'

export function observeVersion(
  words: Int32Array<SharedArrayBuffer>,
  index: number,
  changed: (version: number) => void,
): () => void {
  if (typeof changed !== 'function') throw new TypeError('Expected a change listener')
  const stop = new AbortController()
  let observed = Atomics.load(words, index)
  const observe = async () => {
    try {
      while (!stop.signal.aborted) {
        const version = Atomics.load(words, index)
        if (version !== observed) {
          observed = version
          changed(version)
        }
        if (!stop.signal.aborted) await waitForWord(words, index, observed, stop.signal)
      }
    } catch (error) {
      if (!stop.signal.aborted || error !== stop.signal.reason) {
        queueMicrotask(() => {
          throw error
        })
      }
    }
  }
  void observe()
  return () => stop.abort()
}
