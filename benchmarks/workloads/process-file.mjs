import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
let highlighter
let optimize

// Load only the dependency for this workload, once per isolate.
export default function processFile({ name, source }) {
  if (name.endsWith('.svg')) {
    optimize ??= require('svgo').optimize
    return optimize(source).data
  }

  if (!highlighter) {
    highlighter = require('highlight.js/lib/core')
    highlighter.registerLanguage('javascript', require('highlight.js/lib/languages/javascript'))
  }

  const html = highlighter.highlight(source, { language: 'javascript' }).value
  return `<!doctype html><meta charset="utf-8"><title>${name}</title><pre><code>${html}</code></pre>`
}
