import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import federation from '@originjs/vite-plugin-federation';

// The shell only knows *where* each micro frontend lives (served by the gateway under /mfe/<name>/).
// Each remote is built and deployed on its own; the shell picks up new versions at runtime.
export default defineConfig({
  plugins: [
    react(),
    federation({
      name: 'shell',
      remotes: {
        browse: '/mfe/browse/assets/remoteEntry.js',
        adoption: '/mfe/adoption/assets/remoteEntry.js',
        shelter: '/mfe/shelter/assets/remoteEntry.js',
      },
      shared: ['react', 'react-dom'],
    }),
  ],
  build: {
    target: 'esnext',
    modulePreload: false,
  },
  server: {
    // `npm run dev` against a running stack (docker compose up): APIs, WS and remotes come from the gateway.
    proxy: {
      '/api': 'http://localhost:8080',
      '/mfe': 'http://localhost:8080',
      '/ws': { target: 'ws://localhost:8080', ws: true },
    },
  },
});
