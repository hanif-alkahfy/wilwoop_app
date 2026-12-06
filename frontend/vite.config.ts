import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { fileURLToPath, URL } from 'node:url'
import { defineConfig } from 'vite'

const backend = 'http://localhost:8080'
const proxy = {
  '/health': { target: backend },
  '/auth': { target: backend },
  '/me': { target: backend },
  '/contacts': { target: backend },
  '/contacts/requests': { target: backend },
  '/conversations': { target: backend },
  '/profiles': { target: backend },
  '/messages': { target: backend },
  '/calls': { target: backend },
  '/avatars': { target: backend },
  '/ws': { target: backend, ws: true },
}

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  server: {
    host: true, // dengarkan di semua interface supaya bisa dibuka dari HP di jaringan yang sama
    allowedHosts: ['.trycloudflare.com'], // tunnel cloudflared
    proxy,
  },
})
