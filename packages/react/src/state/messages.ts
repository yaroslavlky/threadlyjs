import { isField, type Fields, type MessageState } from './fields.js'

export function messageStore(fields: Fields) {
  const channel = 'threadly:' + crypto.getRandomValues(new Uint32Array(4)).join('-')
  let notify: (() => void) | undefined

  return {
    read: () => ({ ...fields }),
    capture: (): MessageState => ({ channel, fields: { ...fields } }),

    // Subscribe before a layout effect can start the first worker.
    connect() {
      const receiver = new BroadcastChannel(channel)
      receiver.onmessage = ({ data }: MessageEvent<unknown>) => {
        if (!data || typeof data !== 'object' || !('key' in data) || !('value' in data)) return
        const { key, value } = data
        if (typeof key !== 'string' || !Object.hasOwn(fields, key) || !isField(value)) return
        fields[key] = value
        notify?.()
      }
      return () => receiver.close()
    },

    watch(changed: () => void) {
      notify = changed
      return () => {
        notify = undefined
      }
    },
  }
}
