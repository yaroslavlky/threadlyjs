# Analytics worker

Run `pnpm build` and `pnpm exec vite examples/analytics` for the module-worker demo. It uses a local tag and forwards synthetic calls.

## Run the same tag as a classic script

Serve the two built files from `packages/browser/dist/` as `/threadly/classic.js` and
`/threadly/classic-runtime.js`. Keep both files together on the same origin. Use COOP
`same-origin`, COEP `require-corp` and the JavaScript MIME type. In a separate page entry,
load the local tag with the built-in worker. This entry handles forwarding and has no
`session.run()` handler.

```ts
import { browserWorker } from '@threadlyjs/browser'

const session = browserWorker(new URL('/threadly/classic.js', location.href), {
  type: 'classic',
  scripts: [new URL('./tag.js?no-inline', import.meta.url)],
  forward: ['gtag'],
  events: true,
})

try {
  await session.ready
  Reflect.get(window, 'gtag')('event', 'demo_click')
  await session.flush()
} finally {
  await session.dispose()
}
```

The [compatibility checks](../../tests/browser/compatibility) cover separate third-party snapshots with external requests blocked.
