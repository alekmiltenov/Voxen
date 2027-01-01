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
  middle: [0, 1.5, 0.05],
  shift: [-2, 2, 0.05],
  scanMs: [400, 5000, 200],
  restMs: [500, 5000, 250],
  rate: [0.5, 2, 0.1],
  pitch: [0.5, 2, 0.1],
}

const allowed = {
  mode: Object.keys(modes),
  selectBy: ['LEFT', 'RIGHT', 'UP', 'DOWN', 'CENTER'],
}

// Takes over what fits the defaults, so that old or damaged data cannot stop the app.
export function clean(saved, standard = defaults, key) {
  if (Array.isArray(standard)) return Array.isArray(saved) ? saved : standard
  if (typeof standard === 'object') {
    return Object.fromEntries(Object.entries(standard).map(([name, value]) => [name, clean(saved?.[name], value, name)]))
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

// For a change that could lock somebody out, see KeepMode.jsx.
export function tryOut(part) {
  const before = JSON.stringify(settings.get())
  if (JSON.stringify({ ...settings.get(), ...part }) !== before) change({ ...part, before })
}
export const goBack = () => settings.set(restore(settings.get()))
