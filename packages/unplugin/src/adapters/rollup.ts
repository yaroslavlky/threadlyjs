import type { Plugin } from 'rollup'
import type { PluginOptions } from '../options.js'
import threadly from '../plugin.js'

export type { PluginOptions } from '../options.js'

/** Emit each worker module as a separate Rollup ESM chunk. */
const rollup: (options?: PluginOptions) => Plugin = threadly.rollup

export default rollup
