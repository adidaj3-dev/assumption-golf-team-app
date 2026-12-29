import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'

export default defineConfig({
  // Two pages: the team app, and the public fundraiser on its own.
  build: { rollupOptions: { input: ['index.html', 'give.html'] } },
  plugins: [
    react(),
    VitePWA({
      // 'prompt' (not 'autoUpdate') is what actually makes onNeedRefresh below
      // fire reliably. With autoUpdate, Workbox swaps in the new service
      // worker on its own without telling the already-open page, so a phone
      // relaunching from the home screen can still get served the OLD
      // cached index.html/bundle — which is exactly the "phone shows an
      // older version" symptom. 'prompt' hands control to onNeedRefresh,
      // which we use to force an immediate reload instead of prompting.
      registerType: 'prompt',
      injectRegister: false, // we register manually in main.jsx
      // Phones with the app installed still get the fundraiser page from the site.
      workbox: { navigateFallbackDenylist: [/^\/give\//], globIgnores: ['give.html'] },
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
