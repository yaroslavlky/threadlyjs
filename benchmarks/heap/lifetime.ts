type Reader = { epoch: number; exitConfirmed: boolean }

export function compareLifetimes(
  graph: ReadonlyMap<string, readonly string[]>,
  roots: readonly string[],
  queued: readonly string[],
  retiredEpoch: number,
  readers: readonly Reader[],
) {
  const all = [...graph.keys()].sort()
  function reachable(from: readonly string[]) {
    const seen = new Set<string>()
    const pending = [...from]
    while (pending.length) {
      const id = pending.pop()!
      if (seen.has(id)) continue
      seen.add(id)
      pending.push(...(graph.get(id) ?? []))
    }
    return all.filter((id) => seen.has(id))
  }

  const protectedRoots = [...roots, ...queued]
  const traced = reachable(protectedRoots)
  const references = new Map(all.map((id) => [id, 0]))
  const edges = [...graph.values()].flat()
  for (const id of [...protectedRoots, ...edges]) {
    if (references.has(id)) references.set(id, references.get(id)! + 1)
  }
  const pending = all.filter((id) => references.get(id) === 0)
  while (pending.length) {
    const id = pending.pop()!
    references.delete(id)
    for (const target of graph.get(id) ?? []) {
      const count = references.get(target)
      if (count === undefined) continue
      references.set(target, count - 1)
      if (count === 1) pending.push(target)
    }
  }

  const epochBlocked = readers.some(
    ({ epoch, exitConfirmed }) => !exitConfirmed && epoch <= retiredEpoch,
  )
  return {
    rootsOnly: reachable(roots),
    referenceCounting: all.filter((id) => references.has(id)),
    tracing: traced,
    epochReusable: epochBlocked ? [] : all.filter((id) => !traced.includes(id)),
    arenaReusable:
      protectedRoots.length || readers.some((reader) => !reader.exitConfirmed) ? [] : all,
  }
}
