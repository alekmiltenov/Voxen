import { Eye } from 'lucide-react'
import { listen } from '../server.js'
import { createStore } from '../store.js'
import { BLINK_MS, isQuiet } from './webcam.js'

export const eyeNote = createStore('')

// The eye camera of the headset. The server sends NONE when it cannot tell the direction.
export const eyeCamera = {
  label: 'Eyes',
  detail: 'with the headset',
  icon: Eye,
  lost: 'No signal from the eye camera',
  start(report) {
    let openAt = -Infinity
    return listen('ws/predict', (sample) => {
      const time = performance.now()
      const name = sample && !isQuiet ? sample.name : 'NONE'
      if (name !== 'CLOSED') openAt = time
      if (name !== 'CLOSED' || time - openAt > BLINK_MS) report(name, time)
    }).close
  },
}
