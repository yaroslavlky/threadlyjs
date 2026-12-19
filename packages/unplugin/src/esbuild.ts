import type { Plugin } from 'esbuild'
import threadly from './index.js'

const esbuild: () => Plugin = threadly.esbuild

export default esbuild
