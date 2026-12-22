import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// The PHP application is deployed at http://localhost/rotc in XAMPP.
// During `npm run dev` the browser only talks to the Vite server (same origin,
// so no CORS problems and the PHP session cookie works). Vite forwards:
//   /api/*   ->  <Apache>/rotc/api/*   (PHP endpoints)
//   /rotc/*  ->  <Apache>/rotc/*       (uploaded ID photos and the logo)
// If Apache is not on port 80, set ROTC_APACHE_URL before starting, e.g. in
// PowerShell:  $env:ROTC_APACHE_URL="http://localhost:8080"; npm run dev
const apache = process.env.ROTC_APACHE_URL || 'http://localhost';

export default defineConfig({
  base: './',
  plugins: [react()],
  build: {
    manifest: 'manifest.json',
    outDir: '../dist',
    emptyOutDir: true,
  },
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: apache,
        changeOrigin: true,
        rewrite: (path) => `/rotc${path}`,
      },
      '/rotc': {
        target: apache,
        changeOrigin: true,
      },
    },
  },
});
