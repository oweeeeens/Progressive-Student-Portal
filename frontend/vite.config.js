import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  server: {
    // A fixed port of its own. Vite's default, 5173, is commonly taken by
    // another project's dev server on the same machine; Vite then quietly
    // moves to the next port, and localhost:5173 opens the OTHER app's login
    // page, where the portal's admin account of course does not work.
    // strictPort makes a clash an error instead of a silent move.
    port: 5174,
    strictPort: true,
    // Forwards /api requests to the Express backend during local development
    // so the frontend can call relative paths like fetch('/api/hello').
    proxy: {
      '/api': 'http://localhost:5000',
    },
  },
})
