import { browserWorker, serveBrowser } from '@threadlyjs/browser'

const source = () => new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' })

async function failure(action: () => unknown) {
  try {
    await action()
    return 'unexpected success'
  } catch (error) {
    if (!(error instanceof Error)) throw error
    if ('code' in error && typeof error.code === 'string') return error.code
    return error.name
  }
}

async function exercise() {
  if (!crossOriginIsolated) return failure(() => browserWorker(source))

  const target = document.querySelector('#target')!
  const session = browserWorker<string>(source, { maxElements: 3 })

  try {
    const first = session.run('read')
    const busy = await failure(() => session.run('read'))
    const before = await first

    target.textContent = 'Second'
    const after = await session.run('read')

    target.id = '0:target[?]'
    const page = await session.run('document')
    target.id = 'target'

    const denied = await failure(() => session.run('write'))
    const unchanged = target.textContent

    const invalid = await failure(() => session.run('invalid'))
    const missing = await session.run('missing')
    const limit = await failure(() => session.run('limit'))

    target.textContent = '€'.repeat(30000)
    const overflow = await failure(() => session.run('read'))
    target.textContent = 'Third'
    const recovered = await session.run('read')

    const pending = failure(() => session.run('hang'))
    await session.dispose()

    return {
      busy,
      before,
      after,
      page,
      denied,
      unchanged,
      invalid,
      missing,
      limit,
      overflow,
      recovered,
      pending: await pending,
      closed: await failure(() => session.run('read')),
      main: await failure(() => serveBrowser(() => {})),
      options: await failure(() => browserWorker(source, { timeoutMs: 0 })),
    }
  } finally {
    await session.dispose()
  }
}

async function deadline() {
  const session = browserWorker<string>(source, { timeoutMs: 250 })

  try {
    return await failure(() => session.run('hang'))
  } finally {
    await session.dispose()
  }
}

const result = await exercise()

document.querySelector('output')!.textContent = JSON.stringify({
  result,
  timeout: crossOriginIsolated ? await deadline() : undefined,
})
