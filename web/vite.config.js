import { defineConfig } from 'vite'

export default defineConfig({
  oxc: { jsx: { runtime: 'automatic', importSource: 'preact' } },
  // Feste Dateinamen, weil Umbrel beim Update alte Dateien nicht entfernt.
  build: {
    target: 'es2022', assetsInlineLimit: 0,
    rollupOptions: { output: { entryFileNames: 'app.js', chunkFileNames: '[name].js', assetFileNames: '[name][extname]' } },
  },
  server: { proxy: { '/api': 'http://localhost:8080' } },
})
