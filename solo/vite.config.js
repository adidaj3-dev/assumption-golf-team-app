import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'

export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      // A new version is picked up the next time the app opens, so an update
      // never reloads the page in the middle of a hole.
      registerType: 'autoUpdate',
      injectRegister: 'script-defer',
      workbox: { globPatterns: ['**/*.{js,css,html,svg,png,woff2}'] },
      manifest: {
        name: 'High Roller Golf',
        short_name: 'High Roller Golf',
        start_url: '/',
        display: 'standalone',
        background_color: '#150f2e',
        theme_color: '#150f2e',
        icons: [
          { src: '/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: '/icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: '/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
    }),
  ],
})
