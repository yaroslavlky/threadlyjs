import { tasks } from '../runtime/tasks.mjs'

self.addEventListener('message', async ({ data: { id, key, input } }) => {
  try {
    self.postMessage({ id, value: await tasks[key](input) })
  } catch (error) {
    self.postMessage({ id, error: { name: error.name, message: error.message } })
  }
})
