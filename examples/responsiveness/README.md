# Filter orders in the browser

From the repository root, run `pnpm build` then `pnpm exec vite examples/responsiveness`. Open the URL Vite prints. With the default query `777`, all three buttons find 3,700 matching orders using the same calculation as the React example. The two worker modes send the query and return the summary. Type in the input during a run to see how keeping the main thread available affects the page.

Run `node benchmarks/responsiveness.mjs` to build the example and collect repeatable Chrome timings. See the [performance guide](../../apps/docs/src/content/docs/guide/performance.md) for what the frame intervals measure.
