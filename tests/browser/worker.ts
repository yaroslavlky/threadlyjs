import { serveBrowser, type BrowserElement } from '@threadlyjs/browser'

let previous: BrowserElement | undefined

serveBrowser(({ document }, command: string) => {
  if (command === 'hang') return new Promise(() => {})
  if (command === 'invalid') return document.querySelector('[')
  if (command === 'missing') return document.querySelector('#absent')
  if (command === 'limit') return document.querySelector('output')?.tagName

  const node = document.querySelector('#target')!
  if (command === 'write') node.textContent = 'Changed'

  const same = previous === node
  previous = node

  return [document.title, node.tagName, node.textContent, same]
})
