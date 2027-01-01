import { modes, sources } from './input/sources.js'
import { createSavedStore, useStore } from './store.js'

// What the input engine needs. Every sensor has its own copy.
const engine = { steadyMs: 150, selectBy: 'RIGHT', holdMs: 1000, repeat: false, repeatMs: 700 }

export const defaults = {
  mode: 'touch', // touch, switch, or the name of a sensor
  before: '', // the settings before a change that could lock somebody out, as text, until it is confirmed
  scanMs: 1200, // single switch: how long a row or an item is lit
  rest: false, // resting the mouse pointer on a tile selects it
  restMs: 1500,
  speakFocus: false,
  voice: '',
  rate: 1,
  pitch: 1,
  ...Object.fromEntries(Object.entries(sources).map(([name, source]) => [name, { ...engine, ...source.defaults }])),
}

// smallest, largest, step
export const limits = {
  steadyMs: [0, 800, 50],
  holdMs: [400, 4000, 200],
  repeatMs: [300, 2000, 100],
  size: [0.5, 1.5, 0.1],
  scanMs: [400, 5000, 200],
  restMs: [500, 5000, 250],
  rate: [0.5, 2, 0.1],
  pitch: [0.5, 2, 0.1],
}

const allowed = {
  mode: Object.keys(modes),
  selectBy: ['LEFT', 'RIGHT', 'UP', 'DOWN', 'CENTER', 'BLINK'],
}

// Takes over what fits the defaults, so that old or damaged data cannot stop the app.
export function clean(saved, standard = defaults, key) {
  if (Array.isArray(standard)) return Array.isArray(saved) ? saved : standard
  if (typeof standard === 'object') {
    const result = Object.fromEntries(Object.entries(standard).map(([name, value]) => [name, clean(saved?.[name], value, name)]))
    if (result.selectBy === 'BLINK' && !result.points) result.selectBy = standard.selectBy
    return result
  }
  if (typeof saved !== typeof standard || (allowed[key] && !allowed[key].includes(saved))) return standard
  if (!limits[key]) return saved
  const [smallest, largest] = limits[key]
  return Math.min(Math.max(saved, smallest), largest)
}

// Was the app closed before the change was confirmed? Then the settings before it come back.
export function restore(saved) {
  const now = clean(saved)
  try {
    return { ...clean(JSON.parse(now.before)), before: '' }
  } catch {
    return { ...now, before: '' }
  }
}

export const settings = createSavedStore('voxen', restore)
export const useSettings = () => useStore(settings)
export const change = (part) => settings.set({ ...settings.get(), ...part })

// For a change that could lock somebody out, see KeepMode.jsx. undo() takes back what is not in these settings.
let undoing, confirming
export function confirm() {
  if (confirming) return confirming(finishTrial)
  finishTrial()
}
function finishTrial() {
  confirming = undoing = null
  change({ before: '' })
}
export function tryOut(part, undo, onConfirm) {
  const now = settings.get()
  const text = JSON.stringify(now)
  if (!undo && JSON.stringify({ ...now, ...part }) === text) return
  confirming = onConfirm
  undoing = undo
  change({ ...part, before: now.before || text })
}
export function goBack() {
  undoing?.()
  confirming = undoing = null
  settings.set(restore(settings.get()))
}

// Something that was measured. It stays, also if the change that is being tried goes back.
export function keep(part) {
  const { before } = settings.get()
  change({ ...part, before: before && JSON.stringify({ ...JSON.parse(before), ...part }) })
}
