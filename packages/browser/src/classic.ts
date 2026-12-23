import { acceptChannel } from './channel.js'

// Accept the port synchronously. A message sent during import() would otherwise be lost.
acceptChannel((port) => {
  import('./classic-runtime.js')
    .then(({ startSession }) => startSession(port))
    .catch((error) => {
      // Surface a bootstrap failure to the owner's worker error listener.
      queueMicrotask(() => {
        throw error
      })
    })
})
