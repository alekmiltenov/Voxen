import { Eye } from 'lucide-react'
import { listen } from '../server.js'
import { createStore } from '../store.js'
import { guide } from './webcam.js'

export const eyeNote = createStore('')

// The eye camera of the headset. The server sends NONE when it cannot tell the direction.
export const eyeCamera = {
  label: 'Eyes',
  detail: 'with the headset',
  icon: Eye,
  lost: 'No signal from the eye camera',
  start: (report) => listen('ws/predict', (sample) => report(sample && !guide.get() ? sample.name : 'NONE')).close,
}
