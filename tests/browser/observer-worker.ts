import { serveBrowser } from '@threadlyjs/browser'

serveBrowser(
  (view) =>
    new Promise((resolve) => {
      const target = view.document.getElementById('target')!
      const observer = new view.MutationObserver(([record], source) => {
        source.disconnect()
        resolve([source === observer, record?.target === target, record?.attributeName])
      })
      observer.observe(target, { attributes: true })
      target.setAttribute('data-session', '1')
    }),
)
