import { defineConfig } from 'vite'
import threadly from 'unplugin-threadly/vite'

const headers = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'require-corp',
}

export default defineConfig({
  plugins: [threadly()],
  server: { headers },
  preview: { headers },
})
