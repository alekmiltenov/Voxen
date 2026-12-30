import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, CircleDot, Crosshair, RotateCcw, Undo2 } from 'lucide-react'
import { useState } from 'react'
import { modes } from '../../input/sources.js'
import { centerAgain } from '../../input/webcam.js'
import { change, defaults, settings, useSettings } from '../../settings.js'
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
  const card = (id) => ({ id, value: values[id], set: (value) => change({ [name]: { ...settings.get()[name], [id]: value } }) })
  return [
    choice({ ...card('selectBy'), title: 'Select with', hint: values.selectBy === 'BLINK' ? 'Close both eyes for half a second, then open.' : 'Hold this direction to select. A short movement only moves.', options: values.points ? [...directions, { value: 'BLINK', label: 'Blink' }] : directions }),
    values.selectBy !== 'BLINK' && stepper({ ...card('holdMs'), title: 'Hold time', hint: 'How long to hold it until it selects', show: seconds, less: 'Shorter', more: 'Longer' }),
    stepper({ ...card('steadyMs'), title: 'Reaction time', hint: 'Longer ignores small twitches', show: seconds, less: 'Shorter', more: 'Longer' }),
    onOff({ ...card('repeat'), title: 'Keep moving', hint: 'Moves on while a direction is held' }),
    values.repeat && stepper({ ...card('repeatMs'), title: 'Time between moves', show: seconds, less: 'Shorter', more: 'Longer' }),
  ]
}

function webcamCards(mode, { middle, shift }) {
  const set = (id) => (value) => change({ [mode]: { ...settings.get()[mode], [id]: value } })
  return [
    stepper({ id: 'middle', title: 'Size of the middle', hint: 'Larger is calmer, smaller needs less movement', value: middle, set: set('middle') }),
    stepper({ id: 'shift', title: 'Up and down', hint: 'If it goes up by itself choose less, if down more', value: shift, set: set('shift') }),
    { id: 'center', title: 'Middle', hint: 'After you have moved', buttons: [{ id: 'center again', label: 'Set the middle again', icon: Crosshair, run: centerAgain }] },
  ]
}

const standardTilt = { alpha: 0.5, threshold: 0.35, deadzone: 0.2 }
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

// Back to the values that Voxen comes with, for what this page shows.
function useReset(mode, [tilt, saveTilt]) {
  const [before, setBefore] = useState(null)
  const shown = [...(defaults[mode] ? [mode] : []), 'scanMs', 'rest', 'restMs', 'speakFocus']
  const pick = (from) => Object.fromEntries(shown.map((name) => [name, from[name]]))

  function reset() {
    setBefore({ values: pick(settings.get()), tilt })
    const standard = pick(defaults)
    if (standard[mode]?.points) {
      const { points, trained } = settings.get()[mode]
      standard[mode] = { ...standard[mode], points, trained }
    }
    change(standard)
    if (tilt) saveTilt(standardTilt)
  }
  function undo() {
    change(before.values)
    if (before.tilt) saveTilt(before.tilt)
    setBefore(null)
  }
  const button = before ? { label: 'Undo', icon: Undo2, run: undo } : { label: 'Use standard values', icon: RotateCcw, run: reset }
  return { id: 'reset', title: 'Standard values', hint: 'For everything on this page', buttons: [{ id: 'reset', ...button }] }
}

export function Control({ tabs }) {
  const now = useSettings()
  const { mode } = now
  const head = useServerSettings(mode === 'head' ? 'head/settings' : null)
  const reset = useReset(mode, head)
  const card = (id) => ({ id, value: now[id], set: (value) => change({ [id]: value }) })
  const setMode = (value) => value !== mode && change({ mode: value, previousMode: mode }) // see KeepMode.jsx
  const options = Object.entries(modes).map(([value, { label, detail, icon }]) => ({ value, label, detail, icon }))

  const cards = [
    choice({ id: 'mode', title: 'Input', hint: 'Webcam video stays on this computer.', options, value: mode, set: setMode }),
    ...(now[mode] && !modes[mode].scanning ? engineCards(mode, now[mode]) : []),
    ...(now[mode]?.points ? webcamCards(mode, now[mode]) : []),
    ...headCards(head),
    modes[mode].scanning && stepper({ ...card('scanMs'), title: 'Scan speed', hint: 'How long each row and each tile is lit', show: seconds, less: 'Faster', more: 'Slower' }),
    mode !== 'switch' && onOff({ ...card('rest'), title: 'Resting pointer', hint: 'Resting the mouse on a tile selects it' }),
    mode !== 'switch' && now.rest && stepper({ ...card('restMs'), title: 'Resting time', show: seconds, less: 'Shorter', more: 'Longer' }),
    onOff({ ...card('speakFocus'), title: 'Spoken focus', hint: 'Says aloud where you are' }),
    reset,
  ].filter(Boolean)
  return <SettingsScreen tabs={tabs} cards={cards} />
}
