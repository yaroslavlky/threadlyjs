import { StrictMode, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { useSharedValue, useThread, useThreadMemo } from '@threadlyjs/react'
import { summarize } from './orders.js'

const dollars = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  maximumFractionDigits: 0,
})

function Dashboard() {
  const [query, setQuery] = useState('')
  const report = useThreadMemo(() => summarize(query), [query])
  const progress = useSharedValue(0, { mode: 'message' })
  const audit = useThread(() => {
    progress.value = 0
    let matches = 0
    for (let id = 1; id <= 1_000_000; id++) {
      if (String(id).includes('777')) matches++
      if (id % 10_000 === 0) progress.value = id / 10_000
    }
    return matches
  })

  const error = report.error ?? audit.error
  const peak = report.data?.groups[0]?.cents || 1

  return (
    <>
      <header>
        <strong>Threadly / React</strong>
        <span>1,000,000 simulated orders</span>
      </header>
      <h1>Order analysis</h1>
      <label htmlFor="query">Order ID contains</label>
      <input
        id="query"
        placeholder="Try 777"
        inputMode="numeric"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
      />
      <p role="status">
        {report.pending
          ? 'Filtering…'
          : `${report.data?.count.toLocaleString('en-US') ?? 0} matching orders`}
      </p>
      {error != null && <p role="alert">{String(error)}</p>}
      <table>
        <thead>
          <tr>
            <th>Region</th>
            <th>Orders</th>
            <th>Revenue</th>
          </tr>
        </thead>
        <tbody>
          {report.data?.groups.map((group) => (
            <tr key={group.region}>
              <th scope="row">{group.region}</th>
              <td>{group.orders.toLocaleString('en-US')}</td>
              <td>
                {dollars.format(group.cents / 100)}
                <div className="bar" style={{ width: `${(100 * group.cents) / peak}%` }} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <section>
        <h2>Independent scan</h2>
        <p>Count all IDs containing 777 while you filter the table.</p>
        <button disabled={audit.pending} onClick={() => audit.run()}>
          Scan all orders
        </button>
        <progress aria-label="Scan progress" max={100} value={progress.value} />
        <output>
          {audit.pending ? `${progress.value}%` : audit.data?.toLocaleString('en-US')}
        </output>
      </section>
    </>
  )
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Dashboard />
  </StrictMode>,
)
