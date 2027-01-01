import { RotateCcw, Siren, VolumeX, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import { FitText } from '../components/MessageBar.jsx'
import { Rows } from '../components/Tile.jsx'
import { useGridNav } from '../navigation/useGridNav.js'
import { inRows, useColumns } from '../navigation/useScreen.js'
import { useStore } from '../store.js'
import { alarm } from './alarm.js'
import { startSiren } from './siren.js'

// Covers everything from the choice of Emergency until somebody cancels or closes it.
export function Alarm() {
  const { step, left, text, why, isSent, isLoud } = useStore(alarm)
  const [{ isSirenOn, silence }, setSiren] = useState({ isSirenOn: false, silence: '' })
  useEffect(() => {
    if (isLoud) return startSiren(setSiren)
  }, [isLoud])

  const isSending = step === 'sending'
  // After the countdown every tile has its place, so that none appears under a finger or a resting pointer.
  const tiles = step === 'countdown' ? [
    { id: 'cancel', label: 'Cancel', icon: X, tone: 'primary', run: alarm.close },
  ] : [
    { id: 'again', label: 'Try again', icon: RotateCcw, tone: 'primary', disabled: isSending || isSent, run: alarm.tryAgain },
    { id: 'siren', label: isLoud ? 'Stop the siren' : 'Start the siren', icon: isLoud ? VolumeX : Siren, run: alarm.toggleSiren },
    { id: 'close', label: 'Close', icon: X, disabled: isSending, run: alarm.close },
  ]
  const rows = inRows(tiles, useColumns(3, 3, 1))
  const nav = useGridNav(rows, { start: 'cancel', onBack: alarm.close, isDialog: true })

  return (
    <div className="large-text alarm" role="alertdialog" aria-modal="true" aria-label="Emergency">
      <FitText>I need help!</FitText>
      <div className="alarm-news" role={step === 'countdown' ? 'timer' : 'alert'}>
        <p>{{ countdown: `SMS in ${left} s`, sending: 'Sending the SMS…', done: text }[step]}</p>
        {why && <p>{why}</p>}
        {step === 'done' && !isSent && <p>Call for help out loud{isLoud && isSirenOn && ', the siren keeps going'}</p>}
        {isLoud && silence && <p>{silence}</p>}
      </div>
      <Rows rows={rows} nav={nav} />
    </div>
  )
}
