import type { Plugin } from 'vite'
import type { PluginOptions } from '../options.js'
import threadly from '../plugin.js'

/** Browser policies applied by the Vite adapter. */
export interface ViteOptions extends PluginOptions {
  /** Send COOP and COEP on the dev and preview servers. Off by default. */
  crossOriginIsolation?: boolean
}

/** Build browser workers with Vite and shut down the default pool on hot reload. */
const vite: (options?: ViteOptions) => Plugin = threadly.vite

export default vite
