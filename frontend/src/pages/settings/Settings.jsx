import { Calibration } from './Calibration.jsx'
import { Crosshair, SlidersHorizontal } from 'lucide-react'
import { useNavigate, useParams } from 'react-router-dom'
import { Control } from './Control.jsx'

// To add a section, write a component like Control and name it here. The tabs appear with the second one.
const sections = {
  control: { label: 'Control', icon: SlidersHorizontal, Section: Control },
  calibration: { label: 'Calibration', icon: Crosshair, Section: Calibration },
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
