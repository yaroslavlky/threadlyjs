import type { Plugin } from 'esbuild'
import threadly from '../plugin.js'

/** Emit workers as file assets. Requires bundling, ESM output and an `outdir`. */
const esbuild: () => Plugin = threadly.esbuild

export default esbuild
