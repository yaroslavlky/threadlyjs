import { readFileSync } from 'node:fs'
import { stripTypeScriptTypes } from 'node:module'
import { basename } from 'node:path'
import { compile } from '../compile.js'

export const workerSuffix = '.threadly-worker.mjs'

export function compileNodeModules(filename: string) {
  const source = readFileSync(filename, 'utf8')
  const result = compile(
    source,
    filename,
    './' + encodeURIComponent(basename(filename)) + workerSuffix,
    { workerUrl: true },
  )
  if (!result) throw new Error('No inline Threadly tasks or actors in ' + filename)

  function output(code: string, map: unknown) {
    // Strip mode keeps the offsets in the Babel source map intact.
    const js = filename.endsWith('ts') ? stripTypeScriptTypes(code) : code
    return (
      js +
      '\n//# sourceMappingURL=data:application/json;base64,' +
      Buffer.from(JSON.stringify(map)).toString('base64') +
      '\n'
    )
  }

  return {
    host: output(result.code, result.map),
    worker: output(result.workerCode, result.workerMap),
  }
}
