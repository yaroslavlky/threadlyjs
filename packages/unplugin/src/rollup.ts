import type { Plugin } from 'rollup'
import threadly from './index.js'

const rollup: () => Plugin = threadly.rollup

export default rollup
