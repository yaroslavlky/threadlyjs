import type { Plugin } from 'vite'
import threadly from './index.js'

const vite: () => Plugin = threadly.vite

export default vite
