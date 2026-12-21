import { defineConfig } from 'vite'
import threadly from '@threadlyjs/unplugin/vite'

export default defineConfig({
  plugins: [threadly({ crossOriginIsolation: true, dom: { allowWrites: true } })],
})
