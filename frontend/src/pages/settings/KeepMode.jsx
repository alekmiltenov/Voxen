import { Check, Undo2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import { FitText } from '../../components/MessageBar.jsx'
import { Rows } from '../../components/Tile.jsx'
import { modes } from '../../input/sources.js'
import { useGridNav } from '../../navigation/useGridNav.js'
import { change, useSettings } from '../../settings.js'

const SECONDS = 30

// Whoever chooses an input that does not work for them could not choose anything any more. So the new one has to be
// confirmed with itself, otherwise the previous one comes back.
export function KeepMode({ previous, onDone }) {
  const { mode } = useSettings()
  const [left, setLeft] = useState(SECONDS)
  const isOver = left === 0

  useEffect(() => {
    const timer = setInterval(() => setLeft((seconds) => seconds - 1), 1000)
    return () => clearInterval(timer)
  }, [])
  useEffect(() => {
    if (!isOver) return
    change({ mode: previous })
    onDone()
  }, [isOver, previous, onDone])

  const rows = [[
    { id: 'keep', label: 'Yes, keep it', icon: Check, run: onDone },
    { id: 'undo', label: `No, go back (${left})`, icon: Undo2, run: () => setLeft(0) },
  ]]
  const nav = useGridNav(rows, { onBack: () => setLeft(0) })
  return (
    <div className="large-text" role="dialog" aria-modal="true" data-direct>
      <p>Input: {modes[mode].label}</p>
      <FitText>Does this work for you?</FitText>
      <Rows rows={rows} nav={nav} />
    </div>
  )
}
