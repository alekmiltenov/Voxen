import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

const server = 'http://127.0.0.1:8000'

export default defineConfig({
  plugins: [react()],
  // Works from the server and from any folder on a web host.
  base: './',
  server: {
    fs: { allow: ['..'] }, // for phrases/
    proxy: { '/api': server, '/ws': { target: server, ws: true } },
  },
})
