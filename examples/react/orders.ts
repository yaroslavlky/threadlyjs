const regions = [
  { name: 'Americas', range: 40_000 },
  { name: 'Europe', range: 33_500 },
  { name: 'Asia Pacific', range: 27_000 },
  { name: 'Middle East', range: 20_500 },
  { name: 'Africa', range: 14_000 },
]
const orderCount = 1_000_000

// Generate the same orders in each worker so only the query and summaries cross the boundary.
export function summarize(query: string) {
  const groups = regions.map(({ name, range }) => ({ region: name, range, orders: 0, cents: 0 }))
  let count = 0
  let seed = 42

  for (let id = 1; id <= orderCount; id++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    if (!String(id).includes(query)) continue

    const group = groups[seed % groups.length]!
    group.orders++
    group.cents += 1_000 + (seed % group.range)
    count++
  }

  return { count, groups: groups.sort((a, b) => b.cents - a.cents) }
}
