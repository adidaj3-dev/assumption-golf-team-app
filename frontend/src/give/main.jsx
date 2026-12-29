import React from 'react'
import ReactDOM from 'react-dom/client'
import '@fontsource-variable/archivo/wdth.css'
import '../index.css'
import '../shell/shell.css'
import { fonts } from '../theme.js'
import GivePage from './GivePage.jsx'

// The fundraiser page on its own, without the team app around it: donors open
// it once, from a text, so it stays small and installs nothing on their phone.
ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <div style={{ fontFamily: fonts.body }}><GivePage /></div>
  </React.StrictMode>,
)
