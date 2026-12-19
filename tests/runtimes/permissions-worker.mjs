try {
  await Deno.readTextFile(new URL('./echo-worker.mjs', import.meta.url))
  postMessage({ permission: 'granted' })
} catch (error) {
  postMessage({ permission: 'denied', name: error.name })
}
