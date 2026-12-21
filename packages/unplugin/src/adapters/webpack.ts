import type { WebpackPluginInstance } from 'webpack'
import type { PluginOptions } from '../options.js'
import threadly from '../plugin.js'

export type { PluginOptions } from '../options.js'

/** Use Webpack 5's native worker URL handling to emit browser worker chunks. */
const webpack: (options?: PluginOptions) => WebpackPluginInstance = threadly.webpack

export default webpack
