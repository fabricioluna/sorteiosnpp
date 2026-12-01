/// <reference types="vitest/config" />
import path from 'path';
import fs from 'fs';
import crypto from 'crypto';
import { defineConfig, Plugin } from 'vite';
import react from '@vitejs/plugin-react';

// Gera o dist/sw.js a partir de pwa/sw.js com a lista de arquivos do build (para funcionar offline)
// e uma versão derivada do conteúdo — cada deploy diferente invalida o cache do anterior.
const serviceWorker = (): Plugin => ({
  name: 'snpp-service-worker',
  apply: 'build',
  generateBundle(_, bundle) {
    const publicFiles = ['/', '/index.html', '/manifest.webmanifest', '/logosnpp.webp', '/favicon.png', '/icons/icon-192.png'];
    const built = Object.keys(bundle).filter(f => f.startsWith('assets/')).map(f => `/${f}`);
    const precache = [...publicFiles, ...built];
    const version = crypto.createHash('sha256').update(precache.join('|')).digest('hex').slice(0, 12);
    const source = fs
      .readFileSync(path.resolve(__dirname, 'pwa/sw.js'), 'utf-8')
      .replace('__VERSION__', version)
      .replace('__PRECACHE__', JSON.stringify(precache));
    this.emitFile({ type: 'asset', fileName: 'sw.js', source });
  },
});

export default defineConfig({
  server: {
    port: 3000,
    host: '0.0.0.0',
  },
  plugins: [react(), serviceWorker()],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, '.'),
    },
  },
  build: {
    rollupOptions: {
      output: {
        // Firebase muda pouco entre deploys: separado, fica no cache do navegador.
        manualChunks: { firebase: ['firebase/app', 'firebase/firestore/lite'] },
      },
    },
  },
  test: {
    include: ['tests/**/*.test.ts'],
  },
});
