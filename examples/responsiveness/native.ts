import { summarize } from '../react/orders.js'

self.addEventListener('message', (event: MessageEvent<string>) => {
  try {
    self.postMessage({ result: summarize(event.data) })
  } catch (error) {
    self.postMessage({ error: String(error) })
  }
})
