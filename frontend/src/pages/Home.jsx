import { Bot, GlassWater, HeartPulse, Keyboard, MessageSquareText, Quote, Settings, TriangleAlert } from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import { Screen } from '../components/Screen.jsx'
import { Rows } from '../components/Tile.jsx'
import { alarm } from '../emergency/alarm.js'
import { inRows, useColumns, useScreen } from '../navigation/useScreen.js'

const places = [
  { id: '/speak', label: 'Speak', icon: MessageSquareText },
  { id: '/phrases', label: 'Phrases', icon: Quote },
  { id: '/keyboard', label: 'Keyboard', icon: Keyboard },
  { id: '/pain', label: 'Pain', icon: HeartPulse },
  { id: '/food-and-drink', label: 'Food & drink', icon: GlassWater },
  { id: '/ai-chat', label: 'AI chat', icon: Bot },
]
const always = [
  { id: 'emergency', label: 'Emergency', icon: TriangleAlert, tone: 'danger', wide: true, run: alarm.start },
  { id: '/settings', label: 'Settings', icon: Settings },
]

export default function Home() {
  const navigate = useNavigate()
  const open = (place) => ({ run: () => navigate(place.id), ...place })
  const rows = [...inRows(places.map(open), useColumns(3, 2, 2)), always.map(open)]
  const nav = useScreen(rows, { isHome: true })
  return (
    <Screen title="Voxen" nav={nav}>
      <Rows rows={rows} nav={nav} />
    </Screen>
  )
}
