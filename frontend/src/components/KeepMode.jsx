import { Check, Undo2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import { works } from '../input/input.js'
import { cameraError, guide } from '../input/webcam.js'
import { modes } from '../input/sources.js'
import { useGridNav } from '../navigation/useGridNav.js'
import { change, useSettings } from '../settings.js'
import { useStore } from '../store.js'
import { FitText } from './MessageBar.jsx'
import { Rows } from './Tile.jsx'

const SECONDS = 30

// Whoever chooses an input that does not work for them could not choose anything any more. So the new one has to show
// that it works before it can be kept, otherwise the previous one comes back.
export function KeepMode() {
  const { mode, previousMode } = useSettings()
  const error = useStore(cameraError)
  const isWorking = useStore(works)
  const [left, setLeft] = useState(modes[mode].camera ? 45 : SECONDS)
  const undo = () => change({ mode: previousMode, previousMode: '' })

  useEffect(() => {
    const timer = setInterval(() => setLeft((seconds) => seconds - 1), 1000)
    return () => clearInterval(timer)
  }, [])
  useEffect(() => {
    if (left === 0) change({ mode: previousMode, previousMode: '' })
  }, [left, previousMode])

  const rows = [[
    modes[mode].camera && !error && { id: 'guide', label: 'Calibrate', run: () => guide.set('all') },
    isWorking && !error && { id: 'keep', label: 'Yes, keep it', icon: Check, run: () => change({ previousMode: '' }) },
    { id: 'undo', label: 'No, go back', detail: `by itself in ${left} s`, icon: Undo2, run: undo },
  ].filter(Boolean)]
  const nav = useGridNav(rows, { start: 'undo', onBack: undo })
  return (
    <div className="large-text" role="dialog" aria-modal="true" data-direct>
      <p>Input: {modes[mode].label}</p>
      <FitText>{error || (isWorking ? 'Does this work for you?' : mode === 'touch' ? 'Touch here to try it' : mode === 'blink' ? 'Blink slowly to try it' : 'Move once to try it')}</FitText>
      <Rows rows={rows} nav={nav} />
    </div>
  )
}
