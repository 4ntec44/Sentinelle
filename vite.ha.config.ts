process.env.NODE_ENV = 'production';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import { defineConfig } from 'vite';

export default defineConfig({
  mode: 'production',
  plugins: [react({ jsxRuntime: 'automatic' }), tailwindcss()],
  publicDir: false,
  define: {
    'process.env.NODE_ENV': JSON.stringify('production'),
  },
  resolve: {
    dedupe: ['react', 'react-dom'],
    alias: {
      '@': path.resolve(import.meta.dirname, '.'),
    },
  },
  build: {
    outDir: path.resolve(import.meta.dirname, 'custom_components/sentinelle/frontend'),
    emptyOutDir: true,
    cssCodeSplit: false,
    lib: {
      entry: path.resolve(import.meta.dirname, 'src/ha-entry.tsx'),
      formats: ['es'],
      fileName: () => 'sentinelle-card.js',
    },
    rollupOptions: {
      output: {
        codeSplitting: false,
        entryFileNames: 'sentinelle-card.js',
      },
    },
  },
});
