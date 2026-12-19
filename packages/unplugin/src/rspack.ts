import type { RspackPluginInstance } from '@rspack/core'
import threadly from './index.js'

const rspack: () => RspackPluginInstance = threadly.rspack

export default rspack
