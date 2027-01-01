import { Check, Undo2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import { works } from '../input/input.js'
import { modes } from '../input/sources.js'
import { useGridNav } from '../navigation/useGridNav.js'
import { change, goBack, useSettings } from '../settings.js'
import { useStore } from '../store.js'
import { FitText } from './MessageBar.jsx'
import { Rows } from './Tile.jsx'

const SECONDS = 30

// Whoever chooses an input that does not work for them could not choose anything any more, and the same goes for the
// direction that selects or the resting pointer. So a change has to show that it works before it can be kept, otherwise
// the settings before it come back.
export function KeepMode() {
  const { mode } = useSettings()
  const isWorking = useStore(works)
  const [left, setLeft] = useState(SECONDS)

  useEffect(() => {
    const timer = setInterval(() => setLeft((seconds) => seconds - 1), 1000)
    return () => clearInterval(timer)
  }, [])
  useEffect(() => {
    if (left <= 0) goBack()
  }, [left])

  const rows = [[
    isWorking && { id: 'keep', label: 'Yes, keep it', icon: Check, run: () => change({ before: '' }) },
    { id: 'undo', label: 'No, go back', detail: `by itself in ${left} s`, icon: Undo2, run: goBack },
  ].filter(Boolean)]
  const nav = useGridNav(rows, { start: 'undo', onBack: goBack, isDialog: true })
  return (
    <div className="large-text" role="dialog" aria-modal="true" data-direct>
      <p>Input: {modes[mode].label}</p>
      <FitText>{isWorking ? 'Does this work for you?' : mode === 'touch' ? 'Touch here to try it' : 'Move once to try it'}</FitText>
      <Rows rows={rows} nav={nav} />
    </div>
  )
}
