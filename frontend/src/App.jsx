import { Activity, useEffect } from 'react'
import { Navigate, Route, Routes } from 'react-router-dom'
import { KeepMode } from './components/KeepMode.jsx'
import { LargeText } from './components/LargeText.jsx'
import { Alarm } from './emergency/Alarm.jsx'
import { alarm } from './emergency/alarm.js'
import { startInput } from './input/input.js'
import { centering } from './input/webcam.js'
import { OldCompose, OldKeyboard } from './legacy/Legacy.jsx'
import AIChat, { WriteToAI } from './pages/AIChat.jsx'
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
  const { mode, previousMode } = useSettings()
  const toRead = useStore(unsaid)
  const isCentering = useStore(centering)
  const isAlarm = !!useStore(alarm)
  useEffect(() => startInput(mode), [mode])

  // During an alarm the screen below stands still, and afterwards it goes on where it was.
  return (
    <>
      <div inert={!!(toRead || previousMode)}>
        <Activity mode={isAlarm ? 'hidden' : 'visible'}>
          <Routes>
            <Route path="/" element={<Home />} />
            <Route path="/speak" element={<Speak />} />
            <Route path="/phrases" element={<Phrases />} />
            <Route path="/keyboard" element={<OldKeyboard />} />
            <Route path="/compose" element={<OldCompose />} />
            <Route path="/pain/:part?" element={<Pain />} />
            <Route path="/ai-chat" element={<AIChat />} />
            <Route path="/ai-chat/write" element={<WriteToAI />} />
            <Route path="/food-and-drink" element={<FoodAndDrink />} />
            <Route path="/emergency" element={<Emergency />} />
            <Route path="/settings/:section?" element={<Settings />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </Activity>
      </div>
      {previousMode && <KeepMode />}
      {toRead && !isAlarm && <LargeText {...toRead} />}
      {isCentering && <p className="look-here">Look here</p>}
      {isAlarm && <Alarm />}
    </>
  )
}
