import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5180,
    strictPort: true,
    fs: { allow: ['..'] }, // общие правила лежат в ../shared
    proxy: { '/api': 'http://localhost:3011' },
  },
});
