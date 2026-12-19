import { compile } from '../../packages/compiler/src/index.js'

export const filename = '/src/example.ts'
export const worker = './example.ts?threadly&worker'

export function transform(source: string) {
  const result = compile(source, filename, worker)
  if (!result) throw new Error('Expected an extracted worker')
  return result
}
