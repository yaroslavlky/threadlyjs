import { createTransport } from '../../packages/runtime/dist/browser.mjs'
import { benchmark } from '../runtime/suite.mjs'

const results = await benchmark({
  samples: 50,
  source: new URL('./threadly-worker.mjs', import.meta.url),
  createTransport,
  spawn(receive, fail) {
    const worker = new Worker(new URL('./native-worker.mjs', import.meta.url), { type: 'module' })
    worker.onmessage = (event) => receive(event.data)
    worker.onerror = (event) => fail(new Error(event.message))
    return worker
  },
})
window.benchmarkResults = {
  browser: navigator.userAgent,
  hardwareConcurrency: navigator.hardwareConcurrency,
  crossOriginIsolated,
  memory: performance.memory
    ? {
        usedJSHeapSize: performance.memory.usedJSHeapSize,
        totalJSHeapSize: performance.memory.totalJSHeapSize,
      }
    : null,
  results,
}
document.querySelector('#results').textContent = JSON.stringify(window.benchmarkResults)
