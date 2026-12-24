# Vite

Run `pnpm build` then `pnpm exec vite examples/vite` at the workspace root. Open the local URL printed by Vite. The plugin extracts the tasks and counter class into a separate module worker.

Build with `pnpm exec vite build examples/vite`. Serve the result with COOP and COEP as in `vite.config.ts` to enable the shared counter, graph history and JSON player list. A captured graph lets the worker append the counter value and return the same history node. Each task updates the player list under a writer lock. The host sorts its snapshot because worker completion order can vary. Without isolation the example still runs addition, recursion and the actor. It explicitly reports that shared progress is unavailable.
