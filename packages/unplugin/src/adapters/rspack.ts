import type { RspackPluginInstance } from '@rspack/core'
import type { PluginOptions } from '../options.js'
import threadly from '../plugin.js'

export type { PluginOptions } from '../options.js'

/** Use Rspack 2's native worker URL handling to emit browser worker chunks. */
const rspack: (options?: PluginOptions) => RspackPluginInstance = threadly.rspack

export default rspack
