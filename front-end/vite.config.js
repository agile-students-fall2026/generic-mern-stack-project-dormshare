
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { defineConfig } from 'vite'
import { referencePhotoRedirects } from '../shared/referencePhotoRedirects.mjs'

const referencePhotoAliases = {
  name: 'reference-photo-aliases',
  configureServer(server) {
    server.middlewares.use((request, response, next) => {
      const path = request.url.split('?')[0]
      if (!['GET', 'HEAD'].includes(request.method) || !Object.hasOwn(referencePhotoRedirects, path)) return next()
      response.writeHead(302, { 'Cache-Control': 'no-cache', Location: referencePhotoRedirects[path] })
      response.end()
    })
  },
}

export default defineConfig({
  plugins: [react(), tailwindcss(), referencePhotoAliases],
  server: {
    // Send /api requests to the Express back-end, so pages can use relative paths.
    proxy: {
      '/api': 'http://127.0.0.1:3001',
      // Uploaded listing photos (#290) are served by Express, not Vite.
      '/uploads': 'http://127.0.0.1:3001',
    },
  },
})
