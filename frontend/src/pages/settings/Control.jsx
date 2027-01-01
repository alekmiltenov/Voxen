import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, CircleDot, RotateCcw } from 'lucide-react'
import { modes } from '../../input/sources.js'
import { guide } from '../../input/webcam.js'
import { change, defaults, settings, tryOut, useSettings } from '../../settings.js'
import { choice, onOff, percent, seconds, stepper } from './cards.js'
import { SettingsScreen } from './SettingsScreen.jsx'
import { useServerSettings } from './useServerSettings.js'

const directions = [
  { value: 'LEFT', label: 'Left', icon: ArrowLeft },
  { value: 'RIGHT', label: 'Right', icon: ArrowRight },
  { value: 'UP', label: 'Up', icon: ArrowUp },
  { value: 'DOWN', label: 'Down', icon: ArrowDown },
  { value: 'CENTER', label: 'Middle', icon: CircleDot },
]

// For every sensor: how its directions select and move.
function engineCards(name, values) {
  const card = (id) => ({ id, value: values[id], set: (value, save = change) => save({ [name]: { ...settings.get()[name], [id]: value } }) })
  const short = name === 'eyeCamera' ? 'Closed eyes can be mistaken for a direction.' : 'A short movement only moves.'
  // Whether a blink is recognized has to be tried first, so the guide does that and then saves it.
  const selectBy = (value) => (value === 'BLINK' ? guide.set('BLINK') : card('selectBy').set(value, tryOut))
  return [
    choice({ ...card('selectBy'), set: selectBy, title: 'Select with', hint: values.selectBy === 'BLINK' ? 'Close both eyes for half a second, then open.' : `Hold this direction to select. ${short}`, options: values.points ? [...directions, { value: 'BLINK', label: 'Blink' }] : directions }),
    values.selectBy !== 'BLINK' && stepper({ ...card('holdMs'), title: 'Hold time', hint: 'How long to hold it until it selects', show: seconds, less: 'Shorter', more: 'Longer', harder: 1 }),
    stepper({ ...card('steadyMs'), title: 'Reaction time', hint: 'Longer ignores small twitches', show: seconds, less: 'Shorter', more: 'Longer', harder: 1 }),
    onOff({ ...card('repeat'), title: 'Keep moving', hint: 'Moves on while a direction is held' }),
    values.repeat && stepper({ ...card('repeatMs'), title: 'Time between moves', show: seconds, less: 'Shorter', more: 'Longer' }),
    values.size && stepper({ ...card('size'), title: 'Movement needed', hint: 'Less for small movements, more if it moves by itself', show: percent, harder: 1 }),
  ]
}

const degrees = (tilt) => `${Math.round((Math.asin(tilt) * 180) / Math.PI)}°`

// The server turns the tilt into a direction, so it keeps these.
function headCards([values, save, problem]) {
  if (!values) return []
  function setTilt(threshold, how) {
    const { alpha: _, ...before } = values
    save({ threshold, deadzone: Math.round(threshold * 57) / 100 }) // a direction ends at a little more than half of it
    if (how === tryOut) tryOut({}, () => save(before))
  }
  return [
    stepper({ id: 'threshold', title: 'Tilt needed', hint: problem || 'How far to tilt the head', value: values.threshold, range: [0.1, 0.9, 0.05], show: degrees, set: setTilt, harder: 1 }),
    stepper({ id: 'alpha', title: 'Smoothing', hint: problem || 'More is calmer, less is faster', value: Math.round((1 - values.alpha) * 100) / 100, range: [0, 0.9, 0.1], show: percent,
      set: (smoothing) => save({ alpha: Math.round((1 - smoothing) * 100) / 100 }) }),
  ]
}

// Back to the values that Voxen comes with, for what this page shows. Not for the tilt, because the server keeps it.
function resetCard(mode) {
  const shown = [...(defaults[mode] ? [mode] : []), 'scanMs', 'rest', 'restMs', 'speakFocus']
  const values = Object.fromEntries(shown.map((name) => [name, defaults[name]]))
  function reset() {
    const { points, lids } = settings.get()[mode] ?? {}
    tryOut({ ...values, ...(lids && { [mode]: { ...values[mode], points, lids } }) }) // the calibration stays
  }
  return {
    id: 'reset', title: 'Standard values', hint: mode === 'head' ? 'For everything but the tilt' : 'For everything on this page',
    buttons: [{ id: 'reset', label: 'Use standard values', icon: RotateCcw, run: reset }],
  }
}

export function Control({ tabs }) {
  const now = useSettings()
  const { mode } = now
  const head = useServerSettings(mode === 'head' ? 'head/settings' : null)
  const card = (id) => ({ id, value: now[id], set: (value, save = change) => save({ [id]: value }) })
  const options = Object.entries(modes).map(([value, { label, detail, icon }]) => ({ value, label, detail, icon }))

  const cards = [
    choice({ id: 'mode', title: 'Input', hint: 'Webcam video stays on this computer.', options, value: mode, set: (mode) => tryOut({ mode }) }),
    ...(now[mode] && !modes[mode].scanning ? engineCards(mode, now[mode]) : []),
    ...headCards(head),
    modes[mode].scanning && stepper({ ...card('scanMs'), title: 'Scan speed', hint: 'How long each row and each tile is lit', show: seconds, less: 'Faster', more: 'Slower', harder: -1 }),
    mode !== 'switch' && onOff({ ...card('rest'), set: (rest) => (rest ? change : tryOut)({ rest }), title: 'Resting pointer', hint: 'Resting the mouse on a tile selects it' }),
    mode !== 'switch' && now.rest && stepper({ ...card('restMs'), title: 'Resting time', show: seconds, less: 'Shorter', more: 'Longer', harder: 1 }),
    onOff({ ...card('speakFocus'), title: 'Spoken focus', hint: 'Says aloud where you are' }),
    resetCard(mode),
  ].filter(Boolean)
  return <SettingsScreen tabs={tabs} cards={cards} />
}
