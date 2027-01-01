import { ChevronLeft, ChevronRight, Volume2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import { change, useSettings } from '../../settings.js'
import { listVoices, speak, subscribeVoices, voiceId } from '../../talk/speak.js'
import { stepper } from './cards.js'
import { SettingsScreen } from './SettingsScreen.jsx'

const times = (value) => `${value.toFixed(1)}×`

export function Voice({ tabs }) {
  const { voice, rate, pitch } = useSettings()
  const [voices, setVoices] = useState(listVoices)

  useEffect(() => subscribeVoices(() => setVoices(listVoices())), [])

  const options = [
    { id: '', label: 'Automatic (English)', local: !!voices[0]?.localService },
    ...voices.map((v) => ({
      id: voiceId(v),
      label: `${v.name} (${v.lang})${v.localService ? '' : ' · online'}`,
      local: v.localService,
    })),
  ]
  const index = Math.max(0, options.findIndex((option) => option.id === voice))
  const current = options[index]
  const stepVoice = (delta) => () => change({ voice: options[(index + delta + options.length) % options.length].id })

  const voiceHint = !voices.length
    ? 'No voices are available in this browser yet.'
    : current.local
      ? 'Works offline. English voices are listed first.'
      : 'Needs the internet. Every sentence goes to the maker of this voice.'

  const cards = [
    {
      id: 'voice',
      title: 'Voice',
      hint: voiceHint,
      body: (
        <select
          className="select-input"
          aria-label="Voice"
          value={current.id}
          disabled={options.length <= 1}
          onChange={(event) => change({ voice: event.target.value })}
        >
          {options.map((option) => (
            <option key={option.id} value={option.id}>{option.label}</option>
          ))}
        </select>
      ),
      buttons: [
        { id: 'voice-prev', label: 'Previous', icon: ChevronLeft, name: 'Voice: Previous', disabled: options.length <= 1, run: stepVoice(-1) },
        { id: 'voice-next', label: 'Next', icon: ChevronRight, name: 'Voice: Next', disabled: options.length <= 1, run: stepVoice(1) },
      ],
    },
    {
      id: 'try',
      title: 'Try it',
      hint: 'Hear the chosen voice with these settings.',
      buttons: [{ id: 'hear', label: 'Hear voice', icon: Volume2, tone: 'primary', run: () => speak('Hello, this is how Voxen sounds.') }],
    },
    stepper({ id: 'rate', title: 'Speed', hint: 'How fast Voxen speaks', value: rate, set: (v) => change({ rate: v }), show: times, less: 'Slower', more: 'Faster' }),
    stepper({ id: 'pitch', title: 'Pitch', hint: 'How high or low the voice sounds', value: pitch, set: (v) => change({ pitch: v }), show: times, less: 'Lower', more: 'Higher' }),
  ]

  return <SettingsScreen tabs={tabs} cards={cards} />
}
