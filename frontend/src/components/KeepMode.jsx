import { Check, Undo2 } from 'lucide-react'
import { useEffect, useLayoutEffect, useState } from 'react'
import { hasToShow, isMeantFor, works } from '../input/input.js'
import { cameraError, guide } from '../input/webcam.js'
import { modes } from '../input/sources.js'
import { useGridNav } from '../navigation/useGridNav.js'
import { change, goBack, useSettings } from '../settings.js'
import { useStore } from '../store.js'
import { FitText } from './MessageBar.jsx'
import { Rows } from './Tile.jsx'

const SECONDS = 30

// Whoever chooses an input that does not work for them could not choose anything any more, and the same goes for the
// direction that selects, or for one second too much. So a change has to show that it works before it can be kept,
// otherwise the settings before it come back.
export function KeepMode({ isCovered }) {
  const { mode } = useSettings()
  const error = useStore(cameraError)
  const workingSince = useStore(works)
  const [openedAt] = useState(() => performance.now())
  const [left, setLeft] = useState(modes[mode].camera ? 45 : SECONDS)

  // Each change, and once more after an alert that covered the question.
  useLayoutEffect(() => {
    if (!isCovered) hasToShow()
  }, [isCovered])
  useEffect(() => {
    const timer = setInterval(() => setLeft((seconds) => seconds - 1), 1000)
    return () => clearInterval(timer)
  }, [])
  useEffect(() => {
    if (left <= 0) goBack()
  }, [left])

  const keep = () => isMeantFor(Math.max(openedAt, workingSince)) && change({ before: '' })
  const rows = [[
    modes[mode].camera && !error && { id: 'guide', label: 'Calibrate', run: () => guide.set('all') },
    workingSince && !error && { id: 'keep', label: 'Yes, keep it', icon: Check, run: keep },
    { id: 'undo', label: 'No, go back', detail: `by itself in ${left} s`, icon: Undo2, run: goBack },
  ].filter(Boolean)]
  const nav = useGridNav(rows, { start: 'undo', onBack: goBack, isDialog: true })
  return (
    <div className="large-text" role="dialog" aria-modal="true" aria-label="Keep this change?" data-direct>
      <p>Input: {modes[mode].label}</p>
      <FitText>{error || (workingSince ? 'Does this work for you?' : mode === 'touch' ? 'Touch here to try it' : mode === 'blink' ? 'Blink slowly to try it' : 'Move once to try it')}</FitText>
      <Rows rows={rows} nav={nav} />
    </div>
  )
}
