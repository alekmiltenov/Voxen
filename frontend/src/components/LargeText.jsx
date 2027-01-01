import { Volume2, X } from 'lucide-react'
import { useState } from 'react'
import { isMeantFor } from '../input/input.js'
import { useGridNav } from '../navigation/useGridNav.js'
import { speak, unsaid } from '../talk/speak.js'
import { FitText } from './MessageBar.jsx'
import { Rows } from './Tile.jsx'

// What could not be said aloud, for the other person to read. Covers the whole screen until it is closed.
export function LargeText({ text, why }) {
  const [shownAt] = useState(() => performance.now())
  const close = () => isMeantFor(shownAt) && unsaid.set(null)
  const again = () => isMeantFor(shownAt) && (unsaid.set(null), speak(text))
  const rows = [[{ id: 'close', label: 'Close', icon: X, run: close }, { id: 'again', label: 'Say it again', icon: Volume2, run: again }]]
  const nav = useGridNav(rows, { onBack: close, isDialog: true })
  return (
    <div className="large-text" role="dialog" aria-modal="true" aria-label={text}>
      <p>{why}. Please read this:</p>
      <FitText>{text}</FitText>
      <Rows rows={rows} nav={nav} />
    </div>
  )
}
