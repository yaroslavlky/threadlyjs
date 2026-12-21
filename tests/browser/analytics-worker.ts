import { serveBrowser } from '@threadlyjs/browser'

serveBrowser((window, command: string) => {
  if (command === 'environment') {
    return {
      path: window.location.pathname,
      language: window.navigator.language,
      width: window.screen.width,
      cookie: window.document.cookie,
    }
  }

  if (!('dataLayer' in window)) throw new Error('Missing data layer')

  return window.dataLayer
})
