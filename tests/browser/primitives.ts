import { createDomBridge, getDom, type DomHandle } from '@threadlyjs/browser'
import { actor, parallel, pool, shutdown, thread } from '@threadlyjs/core'

const title = thread((handle: DomHandle) => getDom(handle).document.title)

const update = thread((handle: DomHandle, value: string | null) => {
  const target = getDom(handle).document.querySelector('#target')
  if (!target) throw new Error('Missing target')

  if (value !== null) target.textContent = value

  return { text: target.textContent, origin: performance.timeOrigin }
})

async function failure(call: () => Promise<unknown>) {
  try {
    await call()
    return 'unexpected success'
  } catch (error) {
    if (!(error instanceof Error)) throw error
    return error.message
  }
}

async function exercise() {
  const reader = createDomBridge()
  const writer = createDomBridge({ allowWrites: true })
  const copy = structuredClone(writer.handle)
  const workers = pool({ size: 1, idleMs: 30000 })

  try {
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
      const denied = await failure(() => workers.run(update, [reader.handle, 'Forbidden']))

      writer.dispose()

      const revokedActor = await failure(() => inspector.path())
      const revokedTask = await failure(() => workers.run(update, [copy, 'Revoked']))
      const next = await workers.run(update, [reader.handle, null])

      return {
        initial,
        titles,
        path,
        batch: [written!.text, observed!.text],
        denied,
        revokedActor,
        revokedTask,
        recovered: next.text,
        reusedWorker: written!.origin === next.origin,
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

document.querySelector('output')!.textContent = JSON.stringify(await exercise())
