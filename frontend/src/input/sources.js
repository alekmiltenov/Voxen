import { CircleDot, Hand } from 'lucide-react'
import { eyeCamera } from './eyeCamera.js'
import { head } from './head.js'
import { webcam, webcamHead, blink } from './webcam.js'

// The sensors. To add one, for example EMG or EEG, write a file like head.js and name it here. A source has
//   label, detail, icon
//                   how the settings show it
//   lost            what the screen says while nothing is heard from it
//   defaults        settings that differ from the usual ones, or that only this source has
//   start(report, options)
//                   starts it and returns a function that stops it. Call report() with LEFT, RIGHT, UP, DOWN, CENTER
//                   or NONE several times per second, also when nothing changed: silence counts as a lost signal.
//                   options() gives the present settings.
export const sources = { head, webcam, eyeCamera, webcamHead, blink }

// All ways to use the app. The keyboard works in each of them.
export const modes = {
  touch: { label: 'Touch', detail: 'finger or mouse', icon: Hand },
  switch: { scanning: true, label: 'One switch', detail: 'button, key or tap', icon: CircleDot },
  ...sources,
}
