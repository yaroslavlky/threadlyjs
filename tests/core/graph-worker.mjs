import { atomic, register, shared } from '@threadlyjs/core'

let saved
class Recorder {
  constructor(state) {
    this.state = state
  }
  append(value) {
    this.state.items.push(value)
    return this.state
  }
  keep(node) {
    this.saved = node
  }
  read() {
    return this.saved
  }
}

register(
  {
    edit({ state, alias, bytes }) {
      if (state !== alias.get('again')) throw new Error('Alias lost')
      atomic.add(state, 'count', 1)
      state.items.push(bytes[0])
      state.metadata.status = 'done'
      saved = state
      return { state, node: state.metadata, bytes }
    },
    latest() {
      return saved.count
    },
    detach(state) {
      const node = state.items.pop()
      shared.collect(state)
      return node
    },
    async commit(state) {
      await shared.transaction(state, (draft) => {
        draft.items.push(9)
        draft.metadata.status = 'committed'
      })
    },
    async contend(state, control, writer, total) {
      Atomics.add(control, 0, 1)
      while (Atomics.load(control, 0) < 4) {
        await new Promise((resolve) => globalThis.setTimeout(resolve, 1))
      }
      let retries = 0
      for (let i = 0; i < total;) {
        try {
          if (writer) {
            await shared.transaction(state, (draft) => {
              draft.left--
              draft.right++
            })
          } else {
            const { left, right } = shared.snapshot(state)
            if (left + right !== 2 * total) throw new Error('Torn graph snapshot')
          }
          i++
        } catch (error) {
          if (!['BusyError', 'ConflictError'].includes(error.name) || ++retries > 5000) throw error
          await new Promise((resolve) => globalThis.setTimeout(resolve, 1))
        }
      }
      return total
    },
    async slow(state, control) {
      Atomics.store(control, 0, 1)
      while (!Atomics.load(control, 1)) {
        await new Promise((resolve) => globalThis.setTimeout(resolve, 1))
      }
      state.count = 17
      return state.count
    },
    quit(state) {
      state.count = 42
      globalThis.process.exit(1)
    },
    echo(data) {
      return data
    },
    bump(bytes) {
      bytes[0]++
      return bytes
    },
  },
  { Recorder: { ctor: Recorder, methods: ['append', 'keep', 'read'] } },
)
