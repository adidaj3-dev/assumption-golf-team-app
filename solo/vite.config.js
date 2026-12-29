import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'

// One app, several looks. VITE_THEME names a folder in themes/.
const theme = process.env.VITE_THEME || 'strip'
const folder = fileURLToPath(new URL(`./themes/${theme}`, import.meta.url))
const { icon, color } = JSON.parse(readFileSync(`${folder}/look.json`, 'utf8'))

export default defineConfig({
  publicDir: `${folder}/public`,
  resolve: { alias: { '@theme': `${folder}/theme.jsx` } },
  define: {
    __BUILD__: JSON.stringify({ commit: (process.env.VERCEL_GIT_COMMIT_SHA || 'local').slice(0, 7), at: new Date().toISOString() }),
  },
  plugins: [
    react(),
    { name: 'look', transformIndexHtml: (html) => html.replaceAll('/__ICON__', icon).replaceAll('__COLOR__', color) },
    VitePWA({
      // A new version is picked up the next time the app opens, so an update
      // never reloads the page in the middle of a hole.
      registerType: 'autoUpdate',
      injectRegister: 'script-defer',
      workbox: { globPatterns: ['**/*.{js,css,html,svg,png,webp,woff2}'] },
      manifest: {
        name: 'High Roller Golf',
        short_name: 'High Roller Golf',
        start_url: '/',
        display: 'standalone',
        background_color: color,
        theme_color: color,
        icons: [
          { src: `${icon}-192.png`, sizes: '192x192', type: 'image/png' },
          { src: `${icon}-512.png`, sizes: '512x512', type: 'image/png' },
          { src: `${icon}-512.png`, sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
    }),
  ],
})
