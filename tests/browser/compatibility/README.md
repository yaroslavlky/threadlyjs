# Offline browser compatibility probes

Run `pnpm build`, then `node tests/browser/compatibility/run.mjs /path/to/snapshots`.
Use a directory outside the checkout with the files below. The runner checks each file against the SHA-256 digest in [run.mjs](run.mjs) before executing it. No vendor code is redistributed. A CDN update requires a reviewed snapshot and a new digest. Do not silently substitute the newest version.

| File         | Source                                                                                                             | Assertion                                                |
| ------------ | ------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------- |
| `meta`       | [Meta Pixel](https://connect.facebook.net/en_US/fbevents.js)                                                       | Bootstrap binds `fbq.callMethod`                         |
| `matomo`     | [Matomo 5.5.0](https://raw.githubusercontent.com/matomo-org/matomo/5.5.0/js/piwik.min.js)                          | The tracker consumes the queued site ID                  |
| `jquery`     | [jQuery 3.7.1](https://code.jquery.com/jquery-3.7.1.min.js)                                                        | Parse nested HTML, query the child and read its text     |
| `clarity-js` | `package/build/clarity.js` from [clarity-js 0.8.78](https://registry.npmjs.org/clarity-js/-/clarity-js-0.8.78.tgz) | The upload callback receives the synthetic event on stop |
| `uet`        | [Bing UET](https://bat.bing.com/bat.js)                                                                            | A new tracker exposes `push`                             |

The runner serves loopback files with COOP, COEP and a same-origin CSP, blocks external requests and runs native page and Threadly controls in separate browser contexts. Use an isolated environment with outbound traffic disabled for additional protection. The Clarity CommonJS file runs inside the same exports wrapper in both controls. These probes use synthetic data. They do not test account-backed delivery, replay, downstream CDN assets or consent workflows.

## Issue #10 coverage

These are independent checks of [issue #10](https://github.com/yaroslavlky/threadlyjs/issues/10). The original external suite and Partytown controls are separate. A passing row applies only to the assertion above or the linked worker tests.

| Probes                                                                 | Current coverage                                                                                                                              |
| ---------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| meta, matomo, jqueryClassic, clarity, uet                              | Pinned probes above. UET delivery remains inconclusive.                                                                                       |
| globals, script                                                        | [Classic and mixed scripts](../classic.test.ts) with a real worker, load order, exact dependency URLs, errors and CSP                         |
| animationFrame, intersectionObserver, mutationObserver, resizeObserver | [Observer callbacks](../observers.test.ts), cancellation and cleanup. Snapshot APIs have limits.                                              |
| fetch, xhr, fileTypes, indexedDB                                       | [Worker bindings](../primitives.test.ts). Tests cover relative URLs and payloads, File and Blob, and access to the native IndexedDB factory.  |
| asyncHostCall, customElements, frame, history                          | Restricted. Generic promises, custom element registration, cross-frame references and navigation are outside the synchronous bridge contract. |
| eventDispatch                                                          | Partial. Opt-in passive snapshots, no synchronous forwarding of arbitrary event objects.                                                      |
| jquery, mixpanel, plausible, webgl                                     | Original probes unverified. Only the classic jQuery case above is covered.                                                                    |
| pinterest, posthog                                                     | Inconclusive native controls in the original suite.                                                                                           |

For a release, rerun the original vendor matrix when available. Run throughput, long-task, message-count and retained-heap benchmarks separately on a dedicated host. Successful disposal alone does not measure retention.
