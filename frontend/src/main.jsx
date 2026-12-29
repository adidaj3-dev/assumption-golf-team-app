import React from 'react'
import ReactDOM from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import { registerSW } from 'virtual:pwa-register'
import App from './App.jsx'
import '@fontsource-variable/archivo/wdth.css'
import './index.css'
import './shell/shell.css'

// A new deployed version takes over and reloads the page once, by itself
// (registerType 'autoUpdate' in vite.config.js). Don't reload by hand here:
// a plain reload keeps the old version in charge, so it reloads forever.
// We also poll for updates every 60s ourselves: a home-screen PWA is
// launched, not navigated to, so it may never otherwise ask the server
// whether a new version exists.
registerSW({
  immediate: true,
  onRegisteredSW(_url, registration) {
    if (!registration) return
    setInterval(() => registration.update(), 60 * 1000)
  },
})

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <BrowserRouter>
      <App />
    </BrowserRouter>
  </React.StrictMode>,
)
