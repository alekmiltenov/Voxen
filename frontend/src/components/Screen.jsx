import { ArrowLeft, TriangleAlert } from 'lucide-react'
import { signal } from '../input/input.js'
import { modes } from '../input/sources.js'
import { cameraError } from '../input/webcam.js'
import { useSettings } from '../settings.js'
import { useStore } from '../store.js'
import { needsClick } from '../talk/speak.js'

function HeaderButton({ icon: Icon, label, ...button }) {
  return (
    <button type="button" className="header-button" {...button}>
      <Icon aria-hidden />
      <span>{label}</span>
    </button>
  )
}

// The frame of every screen. nav comes from useScreen. note is a calm remark that something is missing at the moment.
// direct: normal clicks work here also with a single switch, so that a helper can use the mouse.
export function Screen({ ref, title, note, nav, direct, className, children }) {
  const { label, icon, lost } = modes[useSettings().mode]
  const hears = useStore(signal)
  const isSilent = useStore(needsClick)
  const error = useStore(cameraError)
  const remark = error || (!hears ? lost : lost && isSilent ? 'Click once to turn the voice on' : note)

  return (
    <main ref={ref} className={className ? `screen ${className}` : 'screen'} data-direct={direct}>
      <title>{nav.isHome ? 'Voxen' : `${title} – Voxen`}</title>
      <header className="header">
        {nav.isHome ? <img src="./Voxen_icon.png" alt="" /> : <HeaderButton icon={ArrowLeft} label="Back" {...nav.tile('back')} />}
        <div className="header-title">
          <h1>{title}</h1>
          <p role="status">{remark}</p>
        </div>
        <HeaderButton
          icon={icon}
          label={label}
          aria-label={`Settings. Input: ${label}`}
          data-direct
          data-lost={!hears || undefined}
          {...(nav.isHome ? { onClick: nav.openSettings, onFocus: () => nav.place('/settings') } : nav.tile('settings'))}
        />
        {!nav.isHome && <HeaderButton icon={TriangleAlert} label="Help" data-tone="danger" {...nav.tile('help')} />}
      </header>
      {children}
    </main>
  )
}
