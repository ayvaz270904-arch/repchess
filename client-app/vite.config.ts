import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// Одна сборка работает на сервере и на прежнем адресе Cloudflare.
export default defineConfig({
  base: './',
  plugins: [react()],
  build: {
    outDir: '../app',
    emptyOutDir: true,
  },
})
