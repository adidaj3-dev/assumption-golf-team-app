import React from 'react'
import ReactDOM from 'react-dom/client'
import './app.css'
import App from './App.jsx'

// Ask the browser not to clear the saved rounds when space runs low.
navigator.storage?.persist?.().catch(() => {})

ReactDOM.createRoot(document.getElementById('root')).render(<React.StrictMode><App /></React.StrictMode>)
