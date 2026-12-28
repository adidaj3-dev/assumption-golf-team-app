import React from 'react'
import ReactDOM from 'react-dom/client'
import '@fontsource-variable/archivo/wdth.css'
import '@fontsource/bungee/latin-400.css'
import App from './App.jsx'
import './app.css'

// Ask the browser not to clear the saved rounds when space runs low.
navigator.storage?.persist?.().catch(() => {})

ReactDOM.createRoot(document.getElementById('root')).render(<React.StrictMode><App /></React.StrictMode>)
