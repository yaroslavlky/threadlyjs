import type { Plugin } from 'esbuild'
import type { PluginOptions } from '../options.js'
import threadly from '../plugin.js'

export type { PluginOptions } from '../options.js'

/** Emit workers as file assets. Requires bundling, ESM output and an `outdir`. */
const esbuild: (options?: PluginOptions) => Plugin = threadly.esbuild

export default esbuild
