import { readFileSync } from 'node:fs'
import process from 'node:process'
import { createHighlighter } from 'shiki'

const snippets = JSON.parse(readFileSync(0, 'utf8'))
const highlighter = await createHighlighter({
  themes: ['github-dark-default'],
  langs: [...new Set(snippets.map(([lang]) => lang))],
})
const html = snippets.map(([lang, code]) =>
  highlighter.codeToHtml(code.trimEnd(), {
    lang,
    theme: 'github-dark-default',
    colorReplacements: {
      '#0d1117': 'transparent',
      '#7ee787': '#ffbd86',
      '#8b949e': '#a1a1ab',
    },
  }),
)
process.stdout.write(JSON.stringify(html))
