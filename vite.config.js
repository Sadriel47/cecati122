import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  define: {
    'import.meta.env.VITE_CF_PAGES': JSON.stringify(process.env.CF_PAGES || ''),
    'import.meta.env.VITE_CF_PAGES_BRANCH': JSON.stringify(process.env.CF_PAGES_BRANCH || ''),
    'import.meta.env.VITE_CI': JSON.stringify(process.env.CI || ''),
  },
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes('node_modules')) return undefined;
          if (/[/\\]node_modules[/\\](react|react-dom|react-router|react-router-dom|scheduler)[/\\]/.test(id)) {
            return 'vendor-react';
          }
          if (/[/\\]node_modules[/\\]@?firebase[/\\]storage([/\\]|$)/.test(id) || /[/\\]node_modules[/\\]@firebase[/\\]storage/.test(id)) {
            return 'vendor-firebase-storage';
          }
          if (/[/\\]node_modules[/\\](@?firebase)[/\\]/.test(id)) {
            return 'vendor-firebase';
          }
          if (/[/\\]node_modules[/\\]swiper[/\\]/.test(id)) {
            return 'vendor-swiper';
          }
          return undefined;
        },
      },
    },
  },
  server: {
    host: true,
    port: 5173,
  },
});
