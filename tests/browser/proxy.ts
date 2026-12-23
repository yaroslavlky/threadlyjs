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

const detached = thread(() => {
  const fragment = document.createDocumentFragment()
  const box = document.createElement('div')
  fragment.appendChild(box)
  box.innerHTML = '<strong class="name">Name</strong>'
  const name = box.querySelector('.name')!
  const copy = box.cloneNode(true) as Element
  const text = document.createTextNode('!')
  box.appendChild(text)
  const local =
    !box.isConnected &&
    box.ownerDocument === document &&
    name instanceof window.HTMLElement &&
    name === box.firstChild &&
    box.querySelectorAll('strong')[0] === name &&
    copy.firstChild !== name &&
    copy.textContent === 'Name' &&
    name.parentNode === box

  const other = document.implementation.createHTMLDocument('')
  other.body.innerHTML = '<form></form><form></form>'
  const input = document.createElement('input')
  input.type = 'radio'
  input.checked = true
  const probe = document.createElement('div')
  probe.appendChild(input)
  input.disabled = true
  input.value = 'radio'
  const cloned = probe.cloneNode(true).lastChild as HTMLInputElement
  probe.innerHTML = '<textarea>x</textarea>'
  const textarea = probe.cloneNode(true).lastChild as HTMLTextAreaElement
  const holder = document.createElement('div')
  holder.appendChild(input)
  document.body.appendChild(holder)
  const adoptedInput = holder.firstChild as HTMLInputElement
  const forms =
    other instanceof window.Document &&
    other.defaultView === null &&
    other.body.ownerDocument === other &&
    other.body.childNodes.length === 2 &&
    adoptedInput === input &&
    adoptedInput.checked &&
    adoptedInput.disabled &&
    adoptedInput.value === 'radio' &&
    cloned.checked &&
    textarea.defaultValue === 'x'

  holder.remove()
  const styled = document.createElement('div')
  styled.style.color = 'red'
  const anchor = document.createElement('a')
  anchor.href = './destination'
  styled.appendChild(anchor)
  const native =
    styled.style.color === 'red' &&
    anchor.href.endsWith('/destination') &&
    anchor === styled.firstChild

  const data = document.createElement('div')
  const classes = data.classList
  const dataset = data.dataset
  const attributes = data.attributes
  classes.add('before')
  dataset.state = 'one'
  document.body.appendChild(data)
  classes.replace('before', 'after')
  dataset.state = 'two'
  const retained =
    classes === data.classList &&
    dataset === data.dataset &&
    attributes === data.attributes &&
    attributes.getNamedItem('class')?.value === 'after' &&
    data.className === 'after' &&
    data.dataset.state === 'two'
  data.remove()

  const byAttribute = document.createElement('div')
  const byProperty = document.createElement('input')
  const expando = document.createElement('div') as HTMLDivElement & { myValue?: string }
  const tab = document.createElement('div')
  byAttribute.setAttribute('tabindex', '0')
  byProperty.placeholder = 'test'
  expando.myValue = 'assigned'
  tab.tabIndex = 3
  document.body.append(byAttribute, byProperty, expando, tab)
  const writes =
    byAttribute.tabIndex === 0 &&
    byProperty.placeholder === 'test' &&
    expando.myValue === 'assigned' &&
    tab.tabIndex === 3
  for (const element of [byAttribute, byProperty, expando, tab]) element.remove()

  const unsafe = document.createElement('div')
  const rejected: boolean[] = []
  for (const markup of [
    '<script>window.injected = true</script>',
    '<img src="/detached-track">',
    '<span onclick="window.injected = true">bad</span>',
    '<threadly-custom></threadly-custom>',
    '<div style="background:url(/detached-track)"></div>',
  ]) {
    unsafe.innerHTML = markup
    try {
      document.body.appendChild(unsafe)
      rejected.push(false)
    } catch {
      rejected.push(!unsafe.isConnected)
    }
  }

  const appended = document.body.appendChild(fragment)
  const live =
    appended === fragment &&
    !fragment.firstChild &&
    box.isConnected &&
    box === document.body.lastChild &&
    document.querySelector('.name') === name &&
    name.parentNode === box &&
    box.lastChild === text
  name.textContent = 'Updated'
  let blocked = false
  try {
    box.innerHTML = '<i>Blocked</i>'
  } catch {
    blocked = true
  }
  return { local, live, rejected, blocked, forms, native, retained, writes }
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
    const tree = await detached()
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

    return { rendered, tree, restricted, before, revoked, events, disabled }
  } finally {
    reader.dispose()
    await shutdown()
  }
}

document.querySelector('output')!.textContent = JSON.stringify(await exercise())
