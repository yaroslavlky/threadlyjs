import threadly from '@threadlyjs/unplugin/vite'
import { defineConfig } from 'vite'

export default defineConfig({ plugins: [threadly()] })
