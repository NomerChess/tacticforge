import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from 'tailwindcss';
import autoprefixer from 'autoprefixer';
export default defineConfig({
  plugins: [react()],
  css: {
    postcss: {
      plugins: [tailwindcss({ content: ['./index.html', './src/**/*.{ts,tsx}'] }), autoprefixer()],
    },
  },
  server: {
    host: true,
    proxy: { '/socket.io': { target: 'http://localhost:3001', ws: true, changeOrigin: true } },
  },
  worker: { format: 'es' },
});