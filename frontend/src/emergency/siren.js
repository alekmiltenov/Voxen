import { settings } from '../settings.js'
import { hush, speak } from '../talk/speak.js'

const SIREN_S = 4
const WORDS_S = 3 // at normal speed the voices need up to 2.4 seconds, and they start a little late

// A tone, and a slow one that moves it up and down. The browser plays them by itself, also while the page is busy.
function createSiren() {
  const audio = new AudioContext()
  const tone = new OscillatorNode(audio, { type: 'square', frequency: 1200 })
  const sweep = new OscillatorNode(audio, { frequency: 2 })
  const width = new GainNode(audio, { gain: 500 })
  const volume = new GainNode(audio)
  sweep.connect(width).connect(tone.frequency)
  tone.connect(volume).connect(audio.destination)
  sweep.start()
  tone.start()
  return { audio, volume: volume.gain }
}

// Siren and voice call for help, as loud as the app can, until the returned function is called.
// onState({ isSirenOn, silence }) reports whether the siren can be heard, and why siren or voice cannot.
export function startSiren(onState) {
  const problem = { siren: '', voice: '' }
  let siren
  function tell(news) {
    Object.assign(problem, news)
    onState({ isSirenOn: siren?.audio.state === 'running', silence: problem.siren || problem.voice })
  }

  try {
    siren = createSiren()
  } catch {
    tell({ siren: 'This browser has no siren' })
  }
  if (siren?.audio.state === 'running') tell({})

  // Browsers stay silent until the first click or key, and who controls Voxen with the eyes does neither.
  const wake = () => siren?.audio.resume()
  const check = () => tell(siren.audio.state === 'running' ? { siren: '', voice: '' } : { siren: 'The browser stays silent until the first click or key' })
  if (siren) siren.audio.onstatechange = check
  const checkLater = siren && setTimeout(check, 500)
  for (const event of ['pointerup', 'keyup']) addEventListener(event, wake)

  let nextCall = setTimeout(call, 1000)
  function call() {
    // Next to the siren nobody would understand the words, so it steps back for them.
    const words = WORDS_S / Math.min(1, settings.get().rate)
    siren?.volume.setValueAtTime(0.03, siren.audio.currentTime)
    siren?.volume.setValueAtTime(1, siren.audio.currentTime + words)
    speak('Help! I need help!', (why) => tell({ voice: why }))
    nextCall = setTimeout(call, (words + SIREN_S) * 1000)
  }

  return () => {
    clearTimeout(nextCall)
    clearTimeout(checkLater)
    for (const event of ['pointerup', 'keyup']) removeEventListener(event, wake)
    if (siren) siren.audio.onstatechange = null
    siren?.audio.close()
    hush()
    onState({ isSirenOn: false, silence: '' })
  }
}
