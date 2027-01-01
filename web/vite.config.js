import { defineConfig } from 'vite'

export default defineConfig({
  // Der Import aus Microsoft To Do gehört nur ins Webinterface, siehe scripts/build-android.mjs.
  define: { __APP__: JSON.stringify(process.env.HAEKCHEN_APP === '1') },
  oxc: { jsx: { runtime: 'automatic', importSource: 'preact' } },
  // Feste Dateinamen, weil Umbrel beim Update alte Dateien nicht entfernt.
  build: {
    target: 'es2022', assetsInlineLimit: 0,
    rollupOptions: { output: { entryFileNames: 'app.js', chunkFileNames: '[name].js', assetFileNames: '[name][extname]' } },
  },
  server: { proxy: { '/api': 'http://localhost:8080' } },
})
