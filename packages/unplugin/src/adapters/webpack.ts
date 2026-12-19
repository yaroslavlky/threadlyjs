import type { WebpackPluginInstance } from 'webpack'
import threadly from '../plugin.js'

/** Use Webpack 5's native worker URL handling to emit browser worker chunks. */
const webpack: () => WebpackPluginInstance = threadly.webpack

export default webpack
