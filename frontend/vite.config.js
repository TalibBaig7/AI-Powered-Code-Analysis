import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  build: {
    outDir: 'dist',
    // Monaco is split into lazily loaded chunks (see src/components/editor);
    // its core chunk is large by nature but never blocks the first render.
    chunkSizeWarningLimit: 4000,
  },
  worker: {
    format: 'es',
  },
  server: {
    proxy: {
      // Proxy API requests in development to the local backend.
      // The backend serves the same /api/ai/* paths as the Vercel function.
      '/api': {
        target: 'http://localhost:3000',
      },
    },
  },
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.js'],
    include: ['src/**/*.test.{js,jsx}'],
    restoreMocks: true,
  },
})
