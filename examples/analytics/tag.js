/* global window, document */
let clicks = 0

document.addEventListener('click', () => {
  clicks++
})

window.gtag = (command, name) => {
  window.dataLayer.push({ source: 'gtag', command, name, clicks })
}
