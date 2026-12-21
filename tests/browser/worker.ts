import { serveBrowser, type BrowserElement } from '@threadlyjs/browser'

let previous: BrowserElement | undefined

serveBrowser(({ document }, command: string) => {
  if (command === 'hang') return new Promise(() => {})
  if (command === 'invalid') return document.querySelector('[')
  if (command === 'missing') return document.querySelector('#absent')
  if (command === 'limit') return document.querySelector('output')?.tagName

  if (command === 'document') {
    const { head, body } = document
    const id = previous!.getAttribute('id')!

    return {
      URL: document.URL,
      readyState: document.readyState,
      visibilityState: document.visibilityState,
      hidden: document.hidden,
      head: head?.tagName,
      body: body?.tagName,
      sameHead: head === document.querySelector('head'),
      sameBody: body === document.querySelector('body'),
      sameTarget: previous === document.getElementById(id),
      missingId: document.getElementById('target'),
    }
  }

  const node = document.querySelector('#target')!
  if (command === 'write') node.textContent = 'Changed'

  const same = previous === node
  previous = node

  return [document.title, node.tagName, node.textContent, same]
})
