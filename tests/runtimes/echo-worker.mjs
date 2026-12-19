import { capabilities, parentTransport } from '@threadlyjs/runtime'

const transport = parentTransport()
transport.listen(
  (message) => {
    if (message?.probeCapabilities) return transport.post({ capabilities: capabilities() })
    transport.post({ echoed: message })
  },
  (error) => {
    throw error
  },
)
