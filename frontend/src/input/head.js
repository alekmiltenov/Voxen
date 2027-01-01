import { ScanFace } from 'lucide-react'
import { listen } from '../server.js'
import { isQuiet } from './webcam.js'

// The tilt sensor of the headset. The server sends null while the head is upright, and NONE when it loses the sensor.
export const head = {
  label: 'Head tilt',
  detail: 'with the headset',
  icon: ScanFace,
  lost: 'No signal from the head sensor',
  start: (report) => listen('ws/head', (sample) => report(sample && !isQuiet ? (sample.command ?? 'CENTER') : 'NONE')).close,
}
