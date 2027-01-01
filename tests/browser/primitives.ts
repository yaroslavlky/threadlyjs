import { createDomBridge, getDom, type DomHandle } from '@threadlyjs/browser'
import { actor, parallel, pool, shutdown, taskSignal, thread } from '@threadlyjs/core'
import { hasDomGlobals, readRetained, recordUpdate, remember } from './retained.js'

const title = thread((handle: DomHandle) => getDom(handle).document.title)

const update = thread((handle: DomHandle, value: string | null) => {
  const target = getDom(handle).document.querySelector('#target')
  if (!target) throw new Error('Missing target')

  if (value !== null) target.textContent = value

  return { text: target.textContent, sequence: recordUpdate() }
})

const selector = '#target'

function readTarget() {
  return document.querySelector(selector)!
}

const inspect = thread(async (label: string) => {
  await Promise.resolve()

  if (window.document !== document || window.location !== document.location) {
    throw new Error('Inconsistent page identity')
  }

  if (document.getElementById('target') !== readTarget()) {
    throw new Error('Inconsistent element identity')
  }

  return label + readTarget().textContent
})

const write = thread(() => {
  document.querySelector('#target')!.textContent = 'Forbidden'
})

const cookie = thread(() => document.cookie)
const storage = thread(() => window.localStorage.length)

const workerAPIs = thread(async () => {
  const file = new window.File(['from worker'], 'sample.txt')
  const response = await window.fetch('./echo', { method: 'POST', body: file })
  const xhr = new window.XMLHttpRequest()
  const echo = await new Promise<string>((resolve, reject) => {
    xhr.open('POST', './echo')
    xhr.onload = () => resolve(xhr.responseText)
    xhr.onerror = () => reject(new Error('XHR failed'))
    xhr.send('from XHR')
  })
  const controller = new AbortController()
  controller.abort()
  const aborted = await window
    .fetch('./echo', { signal: controller.signal })
    .catch((error) => error.name)

  return {
    fetch: await response.text(),
    echo,
    aborted,
    file: file instanceof Blob && window.File === File,
    db: window.indexedDB === indexedDB && typeof window.indexedDB.open === 'function',
    online: typeof window.navigator.onLine,
    native: typeof fetch,
  }
})

const save = thread(async (started?: Int32Array<SharedArrayBuffer>) => {
  remember(document)
  if (!started) return

  const signal = taskSignal()
  await new Promise<void>((resolve) => {
    signal.addEventListener('abort', () => resolve(), { once: true })
    Atomics.store(started, 0, 1)
    Atomics.notify(started, 0)
  })
})
const previous = thread(() => readRetained())
const clean = thread(() => hasDomGlobals())
const double = thread((value: number) => value * 2)

async function failure(call: () => Promise<unknown>) {
  try {
    await call()
    return 'unexpected success'
  } catch (error) {
    if (!(error instanceof Error)) throw error
    return error.message
  }
}

async function exerciseWithoutIsolation() {
  try {
    return {
      blocked: await failure(() => inspect('blocked: ')),
      ordinary: await double(21),
    }
  } finally {
    await shutdown()
  }
}

async function exercise() {
  const reader = createDomBridge()
  const writer = createDomBridge({ allowWrites: true })
  const copy = structuredClone(writer.handle)
  const workers = pool({ size: 1, idleMs: 30000 })

  try {
    const direct = await inspect('direct: ')
    const concurrent = await parallel(['a: ', 'b: '], inspect)

    const initial = await title(reader.handle)
    const titles = await parallel([reader.handle, copy], title)
    const inspector = await actor(
      class Inspector {
        #view

        constructor(handle: DomHandle) {
          this.#view = getDom(handle)
        }

        path() {
          return this.#view.location.pathname
        }
      },
      copy,
    )

    try {
      const path = await inspector.path()
      const [written, observed] = await workers.batch(update, [
        [writer.handle, 'Shared text'],
        [reader.handle, null],
      ])

      const live = await workers.batch(inspect, [['first: '], ['second: ']])
      const blocked = [await failure(write), await failure(cookie), await failure(storage)]

      await workers.run(save, [])
      const expired = await failure(() => workers.run(previous, []))
      const leaked = await workers.run(clean, [])

      const started = new Int32Array(new SharedArrayBuffer(4))
      const abort = new AbortController()
      const cancelled = failure(() => workers.run(save, [started], { signal: abort.signal }))
      try {
        if ((await Atomics.waitAsync(started, 0, 0, 5000).value) === 'timed-out') {
          throw new Error('DOM worker did not start')
        }
      } finally {
        abort.abort(new Error('Cancelled DOM task'))
      }
      const cancellation = await cancelled
      const expiredAfterAbort = await failure(() => workers.run(previous, []))

      const denied = await failure(() => workers.run(update, [reader.handle, 'Forbidden']))

      writer.dispose()

      const revokedActor = await failure(() => inspector.path())
      const revokedTask = await failure(() => workers.run(update, [copy, 'Revoked']))
      const next = await workers.run(update, [reader.handle, null])

      const isolated = await failure(() => workers.run(previous, [], { isolation: 'dedicated' }))
      const fresh = await inspect.run(['isolated: '], { isolation: 'dedicated' })

      return {
        apis: await workerAPIs(),
        isolated,
        fresh,
        automatic: {
          direct,
          concurrent,
          live,
          blocked,
          expired,
          leaked,
          cancellation,
          expiredAfterAbort,
        },
        initial,
        titles,
        path,
        batch: [written!.text, observed!.text],
        denied,
        revokedActor,
        revokedTask,
        recovered: next.text,
        workerSequence: [written!.sequence, observed!.sequence, next.sequence],
      }
    } finally {
      await inspector.dispose()
    }
  } finally {
    writer.dispose()
    reader.dispose()
    await Promise.all([workers.close(), shutdown()])
  }
}

const result = crossOriginIsolated ? await exercise() : await exerciseWithoutIsolation()
document.querySelector('output')!.textContent = JSON.stringify(result)
