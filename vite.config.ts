import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

const proxy = {
  '/api': {
    // 127.0.0.1, not localhost: the server listens on IPv4, and resolving
    // localhost to ::1 would make every API call fail with 502.
    target: 'http://127.0.0.1:3001',
    changeOrigin: true,
  },
}

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    host: true, // or '0.0.0.0' 
    port: 5173
  },
  preview: { proxy },
})
