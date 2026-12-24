import process from 'node:process'
import { parentTransport } from '@threadlyjs/runtime'
import { serve } from '@threadlyjs/scheduler'

let saved
function frameAdapter(value) {
  if (value?.kind !== 'wrapped') return
  return {
    bytes: value.items[0],
    path: ['items', '0'],
    template: { ...value, items: [null, ...value.items.slice(1)] },
  }
}

serve(
  parentTransport(),
  {
    echo: (value) => value,
    remember(value) {
      saved = value
      return value
    },
    recall: () => saved,
    move(value, _signal, transfer) {
      saved = value
      transfer.push(value.buffer)
      return value
    },
    savedLength: () => saved.byteLength,
    fail() {
      throw new Error('test handler error')
    },
    allocate: (length) => new Uint8Array(length).fill(42),
    async cancel(value, signal) {
      await new Promise((resolve) => signal.addEventListener('abort', resolve, { once: true }))
      return value
    },
    async crash(_value, signal) {
      await new Promise((resolve) => signal.addEventListener('abort', resolve, { once: true }))
      process.exit(1)
    },
  },
  { frameAdapter },
)
