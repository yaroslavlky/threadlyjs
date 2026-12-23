import { execFileSync } from 'node:child_process'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import process from 'node:process'
import threadly from '@threadlyjs/unplugin/vite'
import { build, preview } from 'vite'
import { siteLocation } from './src/site.ts'

const retiredPages = {
  'introduction/overview': 'getting-started/installation',
  'introduction/status': 'getting-started/requirements',
  'introduction/design-philosophy': 'architecture/overview',
  'concepts/threads': 'api/thread',
  'concepts/worker-pools': 'api/pool',
  'concepts/shared-memory': 'guide/data',
  'concepts/atomic-operations': 'api/atomic',
  'concepts/actors': 'api/actor',
  'concepts/compiler': 'guide/captures',
  'project/faq': 'getting-started/installation',
}

const [command, outDir] = process.argv.slice(2)
const { site, base } = siteLocation(
  process.env.GITHUB_REPOSITORY || 'yaroslavlky/threadlyjs',
  process.env.DOCS_URL,
)
process.env.DOCS_URL = site + base
process.env.PYTHONDONTWRITEBYTECODE = '1'

if (command === 'dev') {
  execFileSync('mkdocs', ['serve', '-a', '127.0.0.1:4321', '--watch-theme'], { stdio: 'inherit' })
} else if (command === 'build') {
  execFileSync('mkdocs', ['build', '--strict', ...(outDir ? ['-d', outDir] : [])], {
    stdio: 'inherit',
  })
} else if (command === 'preview') {
  const server = await preview({ base, configFile: false })
  server.printUrls()
} else if (command === 'assets') {
  // MkDocs runs this hook after rendering into dist or its temporary dev directory.
  await build({
    base: './',
    configFile: false,
    plugins: [threadly()],
    build: {
      outDir,
      emptyOutDir: false,
      rolldownOptions: {
        input: 'src/app.ts',
        output: {
          entryFileNames: 'assets/app.js',
          assetFileNames: ({ names }) =>
            names.some((name) => name.endsWith('.css'))
              ? 'assets/[name][extname]'
              : 'assets/[name]-[hash][extname]',
        },
      },
    },
  })
  execFileSync('pnpm', ['exec', 'pagefind', '--site', outDir], { stdio: 'inherit' })

  for (const locale of ['', 'ru/']) {
    for (const [from, to] of Object.entries(retiredPages)) {
      const dir = join(outDir, locale, from)
      const target = base + locale + to + '/'
      await mkdir(dir, { recursive: true })
      await writeFile(
        join(dir, 'index.html'),
        `<!doctype html><meta charset="utf-8"><link rel="icon" href="${base}favicon.svg"><meta http-equiv="refresh" content="0;url=${target}"><a href="${target}">Threadly</a>`,
      )
    }
  }
} else {
  throw new Error('Expected build, dev, preview or assets')
}
