import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'

export default defineConfig({
  // Two pages: the team app, and the public fundraiser on its own.
  build: { rollupOptions: { input: ['index.html', 'give.html'] } },
  plugins: [
    react(),
    VitePWA({
      // The new service worker takes over without waiting for the open page.
      // That also frees phones stuck on an older version, whose cached code
      // can't switch over itself.
      registerType: 'autoUpdate',
      injectRegister: false, // we register manually in main.jsx
      // Phones with the app installed still get the fundraiser page from the site.
      workbox: {
        navigateFallbackDenylist: [/^\/give\//],
        globIgnores: ['give.html'],
        // autoUpdate doesn't set these when we register manually.
        skipWaiting: true,
        clientsClaim: true,
      },
      manifest: {
        name: 'Assumption Golf',
        short_name: 'AU Golf',
        start_url: '/',
        display: 'standalone',
        background_color: '#004b87',
        theme_color: '#004b87',
        icons: [
          // Drawn in frontend/app-icon.svg. Give the files a new name when the
          // icon changes, so phones don't keep a cached copy of the old one.
          { src: '/app-icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: '/app-icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: '/app-icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' }
        ]
      }
    })
  ]
})
