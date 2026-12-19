import { atomic, expose } from 'threadly'
expose({
  increment: (state) => (other) => {
    atomic.add(state, 'count', 1)
    return state === other
  },
  snapshot: (data) => () => ++data.count,
})
