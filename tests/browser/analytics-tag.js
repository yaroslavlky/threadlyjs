const { window, document } = globalThis

if (window.document !== document) throw new Error('Unexpected document')

window.ym = (...args) => window.dataLayer.push(['ym', ...args])
window.gtag = (...args) => window.dataLayer.push(['gtag', ...args])

window.localStorage.setItem('visitor', window.sessionStorage.getItem('session'))
document.cookie = 'visit=recorded; SameSite=Lax'

function track(event) {
  window.dataLayer.push([event.currentTarget, event.type, event.cancelable])
  document.removeEventListener('click', track)
}

document.addEventListener('click', track)
window.addEventListener('click', track)
