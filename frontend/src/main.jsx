import '@fontsource-variable/atkinson-hyperlegible-next'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { HashRouter } from 'react-router-dom'
import App from './App.jsx'
import { findServer } from './server.js'
import './styles.css'
import { prepareSuggestions } from './talk/suggest.js'

findServer()
prepareSuggestions()

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <HashRouter><App /></HashRouter>
  </StrictMode>,
)
