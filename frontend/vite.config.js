import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';

// Dev: `ADMIN_HOST=localhost` on the backend makes http://localhost:5173 the
// admin; add a store domain like `shop.localhost` and open http://shop.localhost:5173.
export default defineConfig({
  plugins: [vue()],
  server: {
    host: true,
    allowedHosts: true,
    proxy: {
      '/api': { target: 'http://localhost:3001', changeOrigin: false },
      '/media': { target: 'http://localhost:3001', changeOrigin: false },
    },
  },
});
