import processFile from './process-file.mjs'

export async function build(files) {
  return files.map(processFile)
}
