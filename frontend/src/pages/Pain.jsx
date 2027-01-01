import { BedDouble, Pill } from 'lucide-react'
import { useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { Body } from '../components/Body.jsx'
import { MessageBar } from '../components/MessageBar.jsx'
import { Screen } from '../components/Screen.jsx'
import { Rows } from '../components/Tile.jsx'
import { inRows, useColumns, useScreen } from '../navigation/useScreen.js'
import { speak } from '../talk/speak.js'

// Left and right are the person's own. "Back" alone would mean two things, because that is also the way to go back.
const parts = [
  { id: 'head', label: 'Head' },
  { id: 'neck', label: 'Neck' },
  { id: 'chest', label: 'Chest' },
  { id: 'stomach', label: 'Stomach' },
  { id: 'right-arm', label: 'Right arm' },
  { id: 'left-arm', label: 'Left arm' },
  { id: 'right-leg', label: 'Right leg' },
  { id: 'left-leg', label: 'Left leg' },
  { id: 'back', label: 'My back' },
]
const wishes = [
  { label: 'Medication', icon: Pill, say: 'I need medication' },
  { label: 'Reposition', icon: BedDouble, say: 'Please help me reposition' },
]
const strengths = [
  { label: 'A little', icon: (icon) => <Bars count={1} {...icon} /> },
  { label: 'A lot', icon: (icon) => <Bars count={2} {...icon} /> },
  { label: 'Very much', icon: (icon) => <Bars count={3} {...icon} /> },
]

const Bars = ({ count, ...icon }) => (
  <svg viewBox="0 0 24 24" fill="currentColor" {...icon}>
    {[1, 2, 3].map((bar) => <rect key={bar} x={bar * 7 - 4} y={21 - bar * 6} width="4" height={bar * 6} rx="1" opacity={bar > count ? 0.3 : 1} />)}
  </svg>
)

function PainScreen({ question, said, markOf, rows, nav }) {
  return (
    <Screen title="Pain" nav={nav}>
      <div className="pain">
        <Body markOf={markOf} />
        <MessageBar text={said} placeholder={question} />
        <Rows rows={rows} nav={nav} />
      </div>
    </Screen>
  )
}

// Speaks a sentence, and keeps it to be shown.
function useSaid() {
  const [said, setSaid] = useState('')
  const say = (text) => (setSaid(text), speak(text))
  return [said, say]
}

function Where() {
  const navigate = useNavigate()
  const [said, say] = useSaid()
  const rows = inRows([
    ...parts.map(({ id, label }) => ({ id: `/pain/${id}`, label, run: () => navigate(`/pain/${id}`) })),
    ...wishes.map(({ say: text, ...wish }) => ({ id: text, ...wish, run: () => say(text) })),
  ], useColumns(4, 2, 2))
  const nav = useScreen(rows)
  const markOf = (part) => (nav.tile(`/pain/${part}`)['data-here'] ? 'here' : undefined)
  return <PainScreen question="Where does it hurt?" said={said} markOf={markOf} rows={rows} nav={nav} />
}

function HowMuch({ part }) {
  const [said, say] = useSaid()
  const name = part.replace('-', ' ')
  const items = strengths.map((strength) => ({
    id: strength.label,
    ...strength,
    run: () => say(`My ${name} hurts ${strength.label.toLowerCase()}`),
  }))
  const rows = inRows(items, useColumns(3, 1, 1))
  const nav = useScreen(rows, { back: '/pain' })
  const markOf = (other) => (other === part ? 'chosen' : undefined)
  return <PainScreen question={`How much does your ${name} hurt?`} said={said} markOf={markOf} rows={rows} nav={nav} />
}

export default function Pain() {
  const { part } = useParams()
  return parts.some(({ id }) => id === part) ? <HowMuch part={part} /> : <Where />
}
