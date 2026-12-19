import type { Plugin } from 'vite'
import threadly from '../plugin.js'

/** Build browser workers with Vite and shut down the default pool on hot reload. */
const vite: () => Plugin = threadly.vite

export default vite
