import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, CircleDot, Crosshair, RotateCcw } from 'lucide-react'
import { modes } from '../../input/sources.js'
import { centerAgain } from '../../input/webcam.js'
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
  const card = (id, save = change) => ({ id, value: values[id], set: (value) => save({ [name]: { ...settings.get()[name], [id]: value } }) })
  const short = name === 'eyeCamera' ? 'Closed eyes count as "Down".' : 'A short movement only moves.'
  return [
    choice({ ...card('selectBy', tryOut), title: 'Select with', hint: `Hold this direction to select. ${short}`, options: directions }),
    stepper({ ...card('holdMs'), title: 'Hold time', hint: 'How long to hold it until it selects', show: seconds, less: 'Shorter', more: 'Longer' }),
    stepper({ ...card('steadyMs'), title: 'Reaction time', hint: 'Longer ignores small twitches', show: seconds, less: 'Shorter', more: 'Longer' }),
    onOff({ ...card('repeat'), title: 'Keep moving', hint: 'Moves on while a direction is held' }),
    values.repeat && stepper({ ...card('repeatMs'), title: 'Time between moves', show: seconds, less: 'Shorter', more: 'Longer' }),
  ]
}

function webcamCards({ middle, shift }) {
  const set = (id) => (value) => change({ webcam: { ...settings.get().webcam, [id]: value } })
  return [
    stepper({ id: 'middle', title: 'Size of the middle', hint: 'Larger is calmer, smaller needs less movement', value: middle, set: set('middle') }),
    stepper({ id: 'shift', title: 'Up and down', hint: 'If it goes up by itself choose less, if down more', value: shift, set: set('shift') }),
    { id: 'center', title: 'Middle', hint: 'After you have moved', buttons: [{ id: 'center again', label: 'Set the middle again', icon: Crosshair, run: centerAgain }] },
  ]
}

const degrees = (tilt) => `${Math.round((Math.asin(tilt) * 180) / Math.PI)}°`

// The server turns the tilt into a direction, so it keeps these.
function headCards([values, save, problem]) {
  if (!values) return []
  return [
    // A direction ends at a little more than half the tilt that starts it.
    stepper({ id: 'threshold', title: 'Tilt needed', hint: problem || 'How far to tilt the head', value: values.threshold, range: [0.1, 0.9, 0.05], show: degrees,
      set: (threshold) => save({ threshold, deadzone: Math.round(threshold * 57) / 100 }) }),
    stepper({ id: 'alpha', title: 'Smoothing', hint: problem || 'More is calmer, less is faster', value: Math.round((1 - values.alpha) * 100) / 100, range: [0, 0.9, 0.1], show: percent,
      set: (smoothing) => save({ alpha: Math.round((1 - smoothing) * 100) / 100 }) }),
  ]
}

// Back to the values that Voxen comes with, for what this page shows. Not for the tilt: the server keeps it, so
// goBack() could not bring it back.
function resetCard(mode) {
  const shown = [...(defaults[mode] ? [mode] : []), 'scanMs', 'rest', 'restMs', 'speakFocus']
  const reset = () => tryOut(Object.fromEntries(shown.map((name) => [name, defaults[name]])))
  return {
    id: 'reset', title: 'Standard values', hint: mode === 'head' ? 'For everything but the tilt' : 'For everything on this page',
    buttons: [{ id: 'reset', label: 'Use standard values', icon: RotateCcw, run: reset }],
  }
}

export function Control({ tabs }) {
  const now = useSettings()
  const { mode } = now
  const head = useServerSettings(mode === 'head' ? 'head/settings' : null)
  const card = (id) => ({ id, value: now[id], set: (value) => change({ [id]: value }) })
  const options = Object.entries(modes).map(([value, { label, detail, icon }]) => ({ value, label, detail, icon }))

  const cards = [
    choice({ id: 'mode', title: 'Input', options, value: mode, set: (mode) => tryOut({ mode }) }),
    ...(now[mode] ? engineCards(mode, now[mode]) : []),
    ...(mode === 'webcam' ? webcamCards(now.webcam) : []),
    ...headCards(head),
    mode === 'switch' && stepper({ ...card('scanMs'), title: 'Scan speed', hint: 'How long each row and each tile is lit', show: seconds, less: 'Faster', more: 'Slower' }),
    mode !== 'switch' && onOff({ ...card('rest'), set: (rest) => (rest ? change : tryOut)({ rest }), title: 'Resting pointer', hint: 'Resting the mouse on a tile selects it' }),
    mode !== 'switch' && now.rest && stepper({ ...card('restMs'), title: 'Resting time', show: seconds, less: 'Shorter', more: 'Longer' }),
    onOff({ ...card('speakFocus'), title: 'Spoken focus', hint: 'Says aloud where you are' }),
    resetCard(mode),
  ].filter(Boolean)
  return <SettingsScreen tabs={tabs} cards={cards} />
}
