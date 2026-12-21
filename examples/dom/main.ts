import { thread } from '@threadlyjs/core'

const update = thread(() => {
  const size = document.getElementById('size')
  if (!size) throw new Error('Missing output element')

  const dimensions = window.innerWidth + ' × ' + window.innerHeight
  size.textContent = dimensions
  document.title = 'Viewport ' + dimensions
})

const button = document.querySelector('button')!

async function refresh() {
  button.disabled = true

  try {
    await update.run([], { timeoutMs: 10000 })
  } catch (error) {
    document.querySelector('output')!.textContent = String(error)
  } finally {
    button.disabled = false
  }
}

button.addEventListener('click', refresh)
await refresh()
