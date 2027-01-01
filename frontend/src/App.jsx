import { useEffect } from 'react'
import { HashRouter, Navigate, Route, Routes } from 'react-router-dom'
import { KeepMode } from './components/KeepMode.jsx'
import { LargeText } from './components/LargeText.jsx'
import { startInput } from './input/input.js'
import { centering } from './input/webcam.js'
import { Legacy, OldCompose, OldKeyboard } from './legacy/Legacy.jsx'
import AIChat from './pages/AIChat.jsx'
import Emergency from './pages/Emergency.jsx'
import FoodAndDrink from './pages/FoodAndDrink.jsx'
import Home from './pages/Home.jsx'
import Pain from './pages/Pain.jsx'
import Phrases from './pages/Phrases.jsx'
import Settings from './pages/settings/Settings.jsx'
import Speak from './pages/Speak.jsx'
import { useSettings } from './settings.js'
import { useStore } from './store.js'
import { unsaid } from './talk/speak.js'

export default function App() {
  const { mode, before } = useSettings()
  const toRead = useStore(unsaid)
  const isCentering = useStore(centering)
  useEffect(() => startInput(mode), [mode])

  return (
    <>
      <div inert={!!(toRead || before)}>
        <HashRouter>
          <Routes>
            <Route path="/" element={<Home />} />
            <Route path="/speak" element={<Speak />} />
            <Route path="/phrases" element={<Phrases />} />
            <Route path="/keyboard" element={<OldKeyboard />} />
            <Route path="/compose" element={<OldCompose />} />
            <Route path="/pain" element={<Legacy><Pain /></Legacy>} />
            <Route path="/ai-chat" element={<Legacy><AIChat /></Legacy>} />
            <Route path="/food-and-drink" element={<FoodAndDrink />} />
            <Route path="/emergency" element={<Emergency />} />
            <Route path="/settings/:section?" element={<Settings />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </HashRouter>
      </div>
      {before && <div inert={!!toRead}><KeepMode isCovered={!!toRead} /></div>}
      {toRead && <LargeText key={toRead.text} {...toRead} />}
      {isCentering && <p className="look-here">Look here</p>}
    </>
  )
}
