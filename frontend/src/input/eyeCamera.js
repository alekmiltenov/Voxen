import { Eye } from 'lucide-react'
import { listen } from '../server.js'

// The eye camera of the headset. The server sends NONE when it cannot tell the direction.
export const eyeCamera = {
  label: 'Eyes',
  detail: 'with the headset',
  icon: Eye,
  lost: 'No signal from the eye camera',
  defaults: { selectBy: 'DOWN' },
  start: (report) => listen('ws/predict', (sample) => report(sample ? sample.name : 'NONE')).close,
}
