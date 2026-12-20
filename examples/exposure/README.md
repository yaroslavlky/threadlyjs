# Exposure histogram

Run `pnpm build` and `pnpm exec vite examples/exposure` from the repository root. Choose a local photo, then choose another one to replace the first analysis. The image stays in the browser.

The page decodes the image and reads canvas pixels on the main thread. A pool with one worker and one waiting place receives the RGBA buffer by transfer. The worker counts rounded luma values using Rec. 709 coefficients, skipping fully transparent pixels. It returns 256 counts and the number of visible pixels. The percentages refer to the first and last bins.

Cancellation rejects the caller immediately. Image decoding can still finish, so the page checks the abort signal before drawing. An obsolete request cannot replace a newer result. The preview canvas keeps its own copy of the pixels after the input buffer detaches.
