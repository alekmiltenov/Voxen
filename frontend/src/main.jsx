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

// Looks and head movements do not count as activity for the computer. It would turn the screen off, and the person could
// not turn it on again. The browser forgets this request whenever the page is hidden.
function keepScreenOn() {
  if (!document.hidden) navigator.wakeLock?.request('screen').catch(() => {})
}
document.addEventListener('visibilitychange', keepScreenOn)
keepScreenOn()

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <HashRouter><App /></HashRouter>
  </StrictMode>,
)
