import type { WebpackPluginInstance } from 'webpack'
import threadly from './index.js'

const webpack: () => WebpackPluginInstance = threadly.webpack

export default webpack
