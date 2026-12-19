import { parentTransport } from '@threadly/runtime'

const transport = parentTransport()
transport.listen(
  (message) => transport.post({ echoed: message }),
  (error) => {
    throw error
  },
)
