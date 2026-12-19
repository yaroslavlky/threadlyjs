import { defineConfig } from 'vite'
import threadly from 'unplugin-threadly/vite'

export default defineConfig({
  plugins: [threadly({ crossOriginIsolation: true })],
})
