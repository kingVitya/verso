import fs from 'node:fs'
import path from 'node:path'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { defineConfig } from 'vite'

const TESSERACT_ASSETS = {
  'worker.min.js': 'node_modules/tesseract.js/dist/worker.min.js',
  'tesseract-core-lstm.wasm.js': 'node_modules/tesseract.js-core/tesseract-core-lstm.wasm.js',
  'tesseract-core-simd-lstm.wasm.js': 'node_modules/tesseract.js-core/tesseract-core-simd-lstm.wasm.js',
  'tesseract-core-relaxedsimd-lstm.wasm.js': 'node_modules/tesseract.js-core/tesseract-core-relaxedsimd-lstm.wasm.js',
}

function tesseractLocalAssets() {
  const rootDir = process.cwd()
  return {
    name: 'tesseract-local-assets',
    configureServer(server) {
      server.middlewares.use('/tesseract', (req, res, next) => {
        const cleanUrl = (req.url || '').split('?')[0].replace(/^\/+/, '')
        const relPath = Object.hasOwn(TESSERACT_ASSETS, cleanUrl) ? TESSERACT_ASSETS[cleanUrl] : null
        if (!relPath) return next()
        const fullPath = path.resolve(rootDir, relPath)
        if (!fs.existsSync(fullPath)) return next()
        res.setHeader('Content-Type', 'application/javascript; charset=utf-8')
        fs.createReadStream(fullPath).pipe(res)
      })
    },
    writeBundle(options) {
      const outDir = options.dir ? path.resolve(options.dir) : path.resolve(rootDir, 'dist')
      const targetDir = path.join(outDir, 'tesseract')
      fs.mkdirSync(targetDir, { recursive: true })
      for (const [name, relPath] of Object.entries(TESSERACT_ASSETS)) {
        const src = path.resolve(rootDir, relPath)
        if (fs.existsSync(src)) {
          fs.copyFileSync(src, path.join(targetDir, name))
        }
      }
    },
  }
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [
    tailwindcss(),
    react(),
    tesseractLocalAssets(),
  ],
})
