import { Volume2, X } from 'lucide-react'
import { useState } from 'react'
import { whenSettled } from '../input/input.js'
import { useGridNav } from '../navigation/useGridNav.js'
import { speak, unsaid } from '../talk/speak.js'
import { FitText } from './MessageBar.jsx'
import { Rows } from './Tile.jsx'

// What could not be said aloud, for the other person to read. Covers the whole screen until it is closed.
export function LargeText({ text, why }) {
  const [isSettled] = useState(whenSettled)
  const close = () => isSettled() && unsaid.set(null)
  const again = () => isSettled() && (unsaid.set(null), speak(text))
  const rows = [[{ id: 'close', label: 'Close', icon: X, run: close }, { id: 'again', label: 'Say it again', icon: Volume2, run: again }]]
  const nav = useGridNav(rows, { onBack: close })
  return (
    <div className="large-text" role="dialog" aria-modal="true" aria-label={text}>
      <p>{why}. Please read this:</p>
      <FitText>{text}</FitText>
      <Rows rows={rows} nav={nav} />
    </div>
  )
}
