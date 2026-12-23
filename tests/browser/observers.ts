import { browserWorker, createDomBridge, getDom, type DomHandle } from '@threadlyjs/browser'
import { actor, pool, shutdown, thread } from '@threadlyjs/core'

const observe = thread(async () => {
  const target = document.getElementById('target')!
  const mutation = new Promise((resolve) => {
    const observer = new window.MutationObserver(([record], source) => {
      source.disconnect()
      resolve([source === observer, record?.target === target, record?.addedNodes[0]?.textContent])
    })
    observer.observe(target, { childList: true })
  })
  const resize = new Promise((resolve) => {
    const observer = new window.ResizeObserver(([entry], source) => {
      source.unobserve(target)
      source.disconnect()
      resolve([entry?.target === target, entry!.contentRect.width > 0])
    })
    observer.observe(target)
  })
  const intersection = new Promise((resolve) => {
    const observer = new window.IntersectionObserver(([entry], source) => {
      source.disconnect()
      resolve([entry?.target === target, entry!.isIntersecting])
    })
    observer.observe(target)
  })
  const frame = new Promise((resolve) => {
    const cancelled = window.requestAnimationFrame(() => resolve('unexpected'))
    window.cancelAnimationFrame(cancelled)
    window.requestAnimationFrame((time) => resolve(Number.isFinite(time)))
  })
  target.textContent = 'Current text'
  return Promise.all([mutation, resize, intersection, frame])
})

const denied = thread((handle: DomHandle) => {
  try {
    getDom(handle).addEventListener('pageshow', () => {})
    return false
  } catch (error) {
    return error instanceof Error && error.message.includes('disabled')
  }
})

const subscriptions = thread((handle: DomHandle) => {
  const view = getDom(handle)
  const { body, documentElement } = view.document
  for (const Observer of [view.ResizeObserver, view.IntersectionObserver]) {
    for (let i = 0; i < 70; i++) {
      const observer = new Observer(() => {})
      observer.observe(body)
      observer.observe(documentElement)
      observer.unobserve(body)
      observer.unobserve(documentElement)
      observer.observe(body)
      observer.unobserve(body)
    }
  }

  // A bridge limits concurrent views. Removing the last listener must release its slot.
  for (let i = 0; i < 70; i++) {
    const view = getDom(handle)
    const listener = () => {}
    view.addEventListener('focus', listener)
    view.removeEventListener('focus', listener)
  }
})

const leak = thread(() => {
  const orphan = new window.MutationObserver(() => {
    document.title = 'Unexpected callback'
  })
  orphan.observe(document.body, { childList: true })
  window.addEventListener('pageshow', () => {
    document.title = 'Unexpected callback'
  })
})

const bridge = createDomBridge({ events: true })
const disabled = createDomBridge()
const tasks = pool({ size: 1 })
const session = browserWorker<void, unknown>(
  () => new Worker(new URL('./observer-worker.ts', import.meta.url), { type: 'module' }),
  { events: true, allowWrites: true },
)
const counter = await actor(
  class Counter {
    #count = 0

    constructor(handle: DomHandle) {
      const view = getDom(handle)
      view.addEventListener('pageshow', () => this.#count++)
    }

    count() {
      return this.#count
    }
  },
  bridge.handle,
)
try {
  const task = await tasks.run(observe, [], { timeoutMs: 8000 })
  const dedicated = await session.run()
  const blocked = await denied(disabled.handle)
  await tasks.run(subscriptions, [bridge.handle])
  await tasks.run(leak, [])
  document.body.appendChild(document.createElement('span'))
  window.dispatchEvent(new Event('pageshow'))
  for (let i = 0; i < 100 && !(await counter.count()); i++) {
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
  const before = await counter.count()
  bridge.dispose()
  window.dispatchEvent(new Event('pageshow'))
  await new Promise((resolve) => setTimeout(resolve, 30))
  const after = await counter.count()
  document.querySelector('output')!.textContent = JSON.stringify({
    task,
    dedicated,
    blocked,
    before,
    after,
    title: document.title,
  })
} finally {
  await Promise.all([session.dispose(), tasks.close(), shutdown(), counter.dispose()])
  bridge.dispose()
  disabled.dispose()
}
