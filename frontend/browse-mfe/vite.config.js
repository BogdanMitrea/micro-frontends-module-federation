import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import federation from '@originjs/vite-plugin-federation';

export default defineConfig({
  base: '/mfe/browse/', // served by the gateway under this prefix
  plugins: [
    react(),
    federation({
      name: 'browse',
      filename: 'remoteEntry.js',
      exposes: { './App': './src/App.jsx' },
      shared: ['react', 'react-dom'],
    }),
  ],
  build: {
    target: 'esnext',
    modulePreload: false,
    cssCodeSplit: false,
  },
  server: {
    port: 5001,
    proxy: { '/api': 'http://localhost:8080' }, // standalone dev against the running stack
  },
});
