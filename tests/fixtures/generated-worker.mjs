import { atomic, expose } from '@threadlyjs/core'

expose(
  {
    increment: (state) => (other) => {
      atomic.add(state, 'count', 1)
      return state === other
    },
    alias: (state) => (other) => state === other,
    snapshot: (data) => () => ++data.count,
  },
  {
    Alias: {
      create: (captured) =>
        class {
          constructor(argument) {
            this.argument = argument
          }

          isAliased() {
            return captured === this.argument
          }
        },
      methods: ['isAliased'],
    },
  },
)
