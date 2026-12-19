import type { RspackPluginInstance } from '@rspack/core'
import threadly from '../plugin.js'

/** Use Rspack 2's native worker URL handling to emit browser worker chunks. */
const rspack: () => RspackPluginInstance = threadly.rspack

export default rspack
