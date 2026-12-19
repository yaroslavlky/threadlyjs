import type { Plugin } from 'rolldown'
import threadly from '../plugin.js'

/** Emit each worker module as a separate Rolldown ESM chunk. */
const rolldown: () => Plugin = threadly.rolldown

export default rolldown
