import { shutdown, thread } from '@threadlyjs/core'
import { summarize } from '../react/orders.js'

type Report = ReturnType<typeof summarize>
const filterOrders = thread((query: string) => summarize(query))
let nativeWorker: Worker | undefined

function filterInNativeWorker(query: string) {
  const worker = (nativeWorker ??= new Worker(new URL('./native.ts', import.meta.url), {
    type: 'module',
  }))
  return new Promise<Report>((resolve, reject) => {
    const listeners = new AbortController()

    worker.addEventListener(
      'message',
      ({ data }) => {
        listeners.abort()
        if ('error' in data) reject(new Error(data.error))
        else resolve(data.result)
      },
      { signal: listeners.signal },
    )

    worker.addEventListener(
      'error',
      (event) => {
        listeners.abort()
        worker.terminate()
        nativeWorker = undefined
        reject(new Error(event.message))
      },
      { signal: listeners.signal },
    )

    worker.postMessage(query)
  })
}

const modes = { main: summarize, native: filterInNativeWorker, threadly: filterOrders }
const query = document.querySelector<HTMLInputElement>('#query')!
const report = document.querySelector<HTMLOutputElement>('#report')!
const status = document.querySelector<HTMLElement>('[role=status]')!
const buttons = [...document.querySelectorAll('button')]

async function measure(run: (query: string) => Report | Promise<Report>, query: string) {
  await new Promise<number>(requestAnimationFrame)
  let previousFrame = performance.now()
  let maxFrameGapMs = 0
  let frame: number
  function measureFrame() {
    const now = performance.now()
    maxFrameGapMs = Math.max(maxFrameGapMs, now - previousFrame)
    previousFrame = now
    frame = requestAnimationFrame(measureFrame)
  }

  frame = requestAnimationFrame(measureFrame)
  try {
    const start = performance.now()
    const result = await run(query)
    const resultMs = performance.now() - start
    await new Promise<number>(requestAnimationFrame)
    return { matches: result.count, resultMs, maxFrameGapMs }
  } finally {
    cancelAnimationFrame(frame)
  }
}

for (const [mode, run] of Object.entries(modes)) {
  document.getElementById(mode)!.addEventListener('click', async () => {
    for (const button of buttons) button.disabled = true
    delete report.dataset.measurement
    status.textContent = 'Filtering…'
    try {
      const result = await measure(run, query.value)
      report.textContent = `${result.matches} matches, ${result.resultMs.toFixed(1)} ms to result, ${result.maxFrameGapMs.toFixed(1)} ms longest frame gap`
      report.dataset.measurement = JSON.stringify(result)
      status.textContent = 'Done'
    } catch (error) {
      status.textContent = String(error)
    } finally {
      for (const button of buttons) button.disabled = false
    }
  })
}

window.addEventListener('pagehide', (event) => {
  if (event.persisted) return
  nativeWorker?.terminate()
  nativeWorker = undefined
  void shutdown().catch(console.error)
})
