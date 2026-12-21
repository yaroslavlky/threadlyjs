import { serveBrowser } from '@threadlyjs/browser'

let clicks = 0

function onClick() {
  clicks++
}

serveBrowser(
  (window, command: string) => {
    const { document } = window
    if (document.defaultView !== window) throw new Error('Inconsistent default view')

    const button = document.querySelector('#created')!

    if (command === 'add') button.addEventListener('click', onClick)
    if (command === 'remove') button.removeEventListener('click', onClick)

    return clicks
  },
  { mode: 'proxy' },
)
