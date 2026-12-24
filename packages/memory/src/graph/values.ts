import type { Ref } from './arena.js'
import { arrayFacade, recordFacade } from './facade-record.js'
import {
  bufferFacade,
  collectionFacade,
  dateFacade,
  regexpFacade,
  viewFacade,
} from './facade-builtins.js'
import type { Context } from './value-graph.js'
import { Tag, invalidBody } from './value-layout.js'

export {
  importGraph,
  importPreparedGraph,
  prepareGraph,
  snapshotGraph,
  type Context,
} from './value-graph.js'
export { edges, remapEdges } from './value-nodes.js'

/** Create the realm-local facade for a validated live node under the arena gate. */
export function createFacade(ctx: Context, ref: Ref): object {
  switch (ctx.arena.tag(ref)) {
    case Tag.Record:
      return recordFacade(ctx, ref)
    case Tag.Array:
      return arrayFacade(ctx, ref)
    case Tag.Map:
      return collectionFacade(ctx, ref, true)
    case Tag.Set:
      return collectionFacade(ctx, ref, false)
    case Tag.Date:
      return dateFacade(ctx, ref)
    case Tag.RegExp:
      return regexpFacade(ctx, ref)
    case Tag.Buffer:
      return bufferFacade(ctx, ref)
    case Tag.View:
      return viewFacade(ctx, ref)
    default:
      throw invalidBody()
  }
}
