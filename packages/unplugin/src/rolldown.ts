import type { Plugin } from 'rolldown'
import threadly from './index.js'

const rolldown: () => Plugin = threadly.rolldown

export default rolldown
