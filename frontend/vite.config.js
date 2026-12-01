import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

const API = 'http://localhost:8000'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  server: {
    proxy: {
      '/api': API,
      '/docs': API,
      '/openapi.json': API,
      '/ws': { target: API, ws: true },
    },
  },
})
