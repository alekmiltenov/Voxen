import { Volume2 } from 'lucide-react'
import { SentenceBuilder } from '../components/SentenceBuilder.jsx'
import { speak } from '../talk/speak.js'
import { learn } from '../talk/spoken.js'

function say(text) {
  speak(text)
  learn(text)
}

export default function Speak() {
  return <SentenceBuilder title="Speak" main={{ label: 'Speak', icon: Volume2, run: say }} />
}
