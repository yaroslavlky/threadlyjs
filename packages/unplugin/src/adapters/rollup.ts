import type { Plugin } from 'rollup'
import threadly from '../plugin.js'

/** Emit each worker module as a separate Rollup ESM chunk. */
const rollup: () => Plugin = threadly.rollup

export default rollup
