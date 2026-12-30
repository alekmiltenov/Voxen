import { Activity, Crosshair, Quote, SlidersHorizontal, Volume2 } from 'lucide-react'
import { useNavigate, useParams } from 'react-router-dom'
import { Calibration } from './Calibration.jsx'
import { Control } from './Control.jsx'
import { PhrasesSettings } from './Phrases.jsx'
import { Status } from './Status.jsx'
import { Voice } from './Voice.jsx'

// To add a section, write a component like Control and name it here. The tabs appear with the second one.
const sections = {
  control: { label: 'Control', icon: SlidersHorizontal, Section: Control },
  calibration: { label: 'Calibration', icon: Crosshair, Section: Calibration },
  phrases: { label: 'Phrases', icon: Quote, Section: PhrasesSettings },
  voice: { label: 'Voice', icon: Volume2, Section: Voice },
  status: { label: 'Status', icon: Activity, Section: Status },
}

export default function Settings() {
  const navigate = useNavigate()
  const { section } = useParams()
  const current = sections[section] ? section : 'control'
  const { Section } = sections[current]
  const tabs = Object.entries(sections).map(([name, { label, icon }]) => ({
    id: name,
    label,
    icon,
    isOn: name === current,
    run: () => navigate(`/settings/${name}`, { replace: true }),
  }))
  return <Section tabs={tabs} />
}
