/// <reference types="vite/client" />
import { pool, thread } from '@threadlyjs/core'

const histogram = thread((pixels: Uint8ClampedArray) => {
  const bins = new Uint32Array(256)
  let visible = 0
  for (let i = 0; i < pixels.length; i += 4) {
    if (pixels[i + 3] === 0) continue
    const luma = Math.round(
      (2126 * pixels[i]! + 7152 * pixels[i + 1]! + 722 * pixels[i + 2]!) / 10000,
    )
    bins[luma] = bins[luma]! + 1
    visible++
  }
  return { bins, visible }
})

const workers = pool({ size: 1, maxQueue: 1 })
const input = document.querySelector<HTMLInputElement>('#photo')!
const preview = document.querySelector<HTMLCanvasElement>('#preview')!
const chart = document.querySelector<HTMLCanvasElement>('#histogram')!
const result = document.querySelector('section')!
const status = document.querySelector<HTMLElement>('[role=status]')!
const cancel = document.querySelector('button')!
let current: AbortController | undefined

function draw(bins: Uint32Array, visible: number) {
  const context = chart.getContext('2d')!
  const peak = Math.max(...bins)
  context.clearRect(0, 0, chart.width, chart.height)
  context.fillStyle = '#c1ee91'
  bins.forEach((count, level) => {
    const height = Math.ceil((chart.height * count) / peak)
    context.fillRect(level * 3, chart.height - height, 3, height)
  })
  const percent = (count: number) => ((count / visible) * 100).toFixed(1) + '%'
  document.querySelector('output')!.textContent =
    `${visible.toLocaleString('en')} visible pixels · ${percent(bins[0]!)} black · ${percent(bins[255]!)} white`
  result.hidden = false
}

async function analyze(file: File, signal: AbortSignal) {
  const image = await createImageBitmap(file)
  const context = preview.getContext('2d', { willReadFrequently: true })!
  try {
    signal.throwIfAborted()
    preview.width = image.width
    preview.height = image.height
    context.drawImage(image, 0, 0)
  } finally {
    image.close()
  }
  const pixels = context.getImageData(0, 0, preview.width, preview.height).data
  const { bins, visible } = await workers.run(histogram, [pixels], {
    transfer: [pixels.buffer],
    timeoutMs: 15000,
    signal,
  })
  signal.throwIfAborted()
  if (!visible) throw new Error('The image is fully transparent.')
  draw(bins, visible)
}

input.addEventListener('change', async () => {
  const file = input.files?.[0]
  if (!file) return
  input.value = ''
  current?.abort()
  const request = new AbortController()
  current = request
  result.hidden = true
  cancel.disabled = false
  status.textContent = 'Analyzing ' + file.name + '…'
  let message = file.name
  try {
    await analyze(file, request.signal)
  } catch (error) {
    message = request.signal.aborted ? 'Cancelled' : String(error)
  }
  if (current !== request) return
  status.textContent = message
  current = undefined
  cancel.disabled = true
})

cancel.addEventListener('click', () => current?.abort())
window.addEventListener('pagehide', (event) => {
  if (event.persisted) return
  current?.abort()
  void workers.close().catch(console.error)
})
if (import.meta.hot) import.meta.hot.dispose(() => workers.close(0))
