import type { Plugin } from 'rolldown'
import type { PluginOptions } from '../options.js'
import threadly from '../plugin.js'

export type { PluginOptions } from '../options.js'

/** Emit each worker module as a separate Rolldown ESM chunk. */
const rolldown: (options?: PluginOptions) => Plugin = threadly.rolldown

export default rolldown
