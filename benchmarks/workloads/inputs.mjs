import { readFileSync, readdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'

const require = createRequire(import.meta.url)

function load(directory, extension) {
  return readdirSync(directory)
    .filter((name) => name.endsWith(extension))
    .sort()
    .map((name) => ({ name, source: readFileSync(join(directory, name), 'utf8') }))
}

export function flags() {
  const root = dirname(require.resolve('flag-icons/package.json'))
  return load(join(root, 'flags', '4x3'), '.svg')
}

export function documentation() {
  const modules = load(dirname(require.resolve('lodash-es/package.json')), '.js')
  const chapters = []
  for (let i = 0; i < modules.length; i += 16) {
    const group = modules.slice(i, i + 16)
    const source = group.map((file) => '// ' + file.name + '\n' + file.source).join('\n;\n')
    chapters.push({ name: group[0].name + ' … ' + group.at(-1).name, source })
  }

  return {
    chapters,
    modules: modules.length,
    preview: modules.find((file) => file.name === 'filter.js'),
  }
}
