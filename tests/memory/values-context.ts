import { Arena, type Ref } from '../../packages/memory/src/graph/arena.js'
import { createFacade, type Context } from '../../packages/memory/src/graph/values.js'

const handles = new WeakMap<object, { arena: Arena; ref: Ref }>()

export function valuesContext(arena: Arena): Context {
  const local = new Map<number, object>()
  return {
    arena,
    run: (write, operation) => arena.run(write, operation),
    lookup(value) {
      const handle = handles.get(value)
      if (handle && handle.arena !== arena) throw new TypeError('Cross-graph handle')
      return handle?.ref
    },
    wrap(ref) {
      const existing = local.get(ref.slot)
      if (existing && handles.get(existing)?.ref.generation === ref.generation) return existing
      const facade = createFacade(this, ref)
      handles.set(facade, { arena, ref })
      arena.pin(ref)
      local.set(ref.slot, facade)
      return facade
    },
  }
}
