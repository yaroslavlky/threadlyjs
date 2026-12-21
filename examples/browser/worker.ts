import { serveBrowser } from '@threadlyjs/browser'

serveBrowser(({ document }, selector: string) => {
  const status = document.querySelector(selector)
  if (!status) throw new Error('Missing status element')

  status.textContent = 'Updated by a worker'

  return document.title + ' / ' + status.tagName
})
