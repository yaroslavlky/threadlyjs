import { browserWorker, createDomBridge, getDom } from '@threadlyjs/browser'
import { shutdown, thread } from '@threadlyjs/core'

const render = thread(() => {
  const root = document.querySelector('main')!
  const button = document.createElement('button')

  button.id = 'created'
  button.textContent = 'Created in a worker'
  button.classList.add('primary', 'active')
  button.dataset.source = 'thread'
  button.style.display = 'block'
  button.style.boxSizing = 'border-box'
  button.style.width = '160px'
  button.style.height = '48px'
  button.setAttribute('aria-pressed', 'true')

  const appended = root.appendChild(button)
  button.focus({ preventScroll: true })

  // Read past the default 1,024-object budget and keep the first snapshot across a resize.
  const initial = button.getBoundingClientRect()
  button.style.width = '180px'

  let matches = 0
  for (let index = 0; index < 1100; index++) {
    const rect = button.getBoundingClientRect()
    if (rect.width === 180 && rect.height === 48) matches++
  }

  const buttons = document.querySelectorAll('main button')
  const iterated: string[] = []
  for (const item of buttons) iterated.push(item.id)

  const visited: string[] = []
  buttons.forEach((item, index) => visited.push(index + '-' + item.id))

  const pixel = new window.Image(2, 3)
  const beacon = window.navigator.sendBeacon('/threadly-beacon', 'local-event')

  const result = {
    beacon,
    image: {
      width: pixel.width,
      height: pixel.height,
      matches: pixel instanceof window.Image && pixel instanceof window.HTMLImageElement,
      detached: !pixel.isConnected,
    },
    types: [
      document instanceof window.Document,
      button instanceof window.Node,
      button instanceof window.Element,
      button instanceof window.HTMLElement,
      button instanceof window.HTMLImageElement,
      {} instanceof window.Node,
    ],
    hasMethods: 'createElement' in document && 'appendChild' in button,
    sameNode: appended === button && buttons[2] === button && root.lastElementChild === button,
    sameDocument:
      button.ownerDocument === document &&
      window.document === document &&
      document.defaultView === window,
    display: window.getComputedStyle(button).display,
    layout: { matches, width: initial.width, json: initial.toJSON().width },
    iterated,
    visited,
  }

  buttons[0]!.remove()
  return result
})

const reader = createDomBridge()
type Handle = typeof reader.handle

const inspect = thread((handle: Handle) => {
  const view = getDom(handle)
  const root = view.document.querySelector('main')!
  const first = root.querySelector('button')!

  function denied(action: () => unknown) {
    try {
      action()
      return false
    } catch {
      return true
    }
  }

  if (typeof view.Image !== 'undefined') throw new Error('Image requires a write grant')
  if (!denied(() => view.navigator.sendBeacon('/threadly-beacon', 'denied'))) {
    throw new Error('Beacon requires a write grant')
  }

  const write = denied(() => {
    first.textContent = 'Forbidden'
  })
  const append = denied(() => root.appendChild(first))
  const cookies = denied(() => view.document.cookie)
  const storage = denied(() => view.localStorage.length)

  return { write, append, cookies, storage, text: first.textContent }
})

const title = thread((handle: Handle) => getDom(handle).document.title)

const source = () => new Worker(new URL('./proxy-worker.ts', import.meta.url), { type: 'module' })

async function exerciseEvents() {
  const enabled = browserWorker<string, number>(source, { events: true })
  const button = document.querySelector<HTMLButtonElement>('#created')!

  try {
    await enabled.run('add')

    // Each read follows the event frame on the same connection.
    document.querySelector<HTMLButtonElement>('#second')!.click()
    const sibling = await enabled.run('read')

    button.click()
    const clicked = await enabled.run('read')

    await enabled.run('remove')
    button.click()
    const removed = await enabled.run('read')

    return { sibling, clicked, removed }
  } finally {
    await enabled.dispose()
  }
}

async function eventsDisabled() {
  const session = browserWorker<string, number>(source)

  try {
    const blocked = await session.run('add').then(
      () => false,
      () => true,
    )

    document.querySelector<HTMLButtonElement>('#created')!.click()
    return { blocked, count: await session.run('read') }
  } finally {
    await session.dispose()
  }
}

async function exercise() {
  try {
    const rendered = await render()
    const handle = structuredClone(reader.handle)
    const restricted = await inspect(handle)
    const before = await title(handle)

    reader.dispose()
    const revoked = await title(handle).then(
      () => false,
      () => true,
    )

    const events = await exerciseEvents()
    const disabled = await eventsDisabled()

    return { rendered, restricted, before, revoked, events, disabled }
  } finally {
    reader.dispose()
    await shutdown()
  }
}

document.querySelector('output')!.textContent = JSON.stringify(await exercise())
