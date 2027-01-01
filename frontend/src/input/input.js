import { settings } from '../settings.js'
import { createStore } from '../store.js'
import { createEngine } from './engine.js'
import { listen, listenToSwitch, watchPointer } from './pointer.js'
import { modes, sources } from './sources.js'
import { isBlinking } from './webcam.js'

// From sensors, keys and switches to the screen that is on top.
//
// The commands are LEFT RIGHT UP DOWN SELECT BACK. A single switch has two of its own: STEP lights up the next row or
// item, PRESS is the switch. HERE asks a screen to show where its focus is.

const SILENT_MS = 1500 // a sensor that says nothing for this long is lost
const TYPING_MS = 20000 // a text field in which nobody typed for this long is forgotten
const DIRECTIONS = ['LEFT', 'RIGHT', 'UP', 'DOWN', 'CENTER']
const KEYS = { ArrowLeft: 'LEFT', ArrowRight: 'RIGHT', ArrowUp: 'UP', ArrowDown: 'DOWN', Enter: 'SELECT', ' ': 'SELECT', Escape: 'BACK' }

export const signal = createStore(true) // false while the chosen sensor is not heard
export const works = createStore(0) // since when it is known that the chosen input works, or 0
const itWorks = () => works.get() || works.set(performance.now())
// Choosing with a switch takes two presses at the right moment, which is proof enough.
export const hasToShow = () => works.set(settings.get().mode === 'switch' ? performance.now() : 0)

const screens = []
const dialogs = [] // cover every screen, also one that opens later
let isNew = false // another screen is on top since the last sample of the sensor
let scanning = false
let nextStep, closed

const toTop = (command) => (dialogs.at(-1) ?? screens.at(-1))?.(command)

// Scanning and sensors wait while a helper types, or they would take the cursor away. A forgotten text field must not
// stop anybody.
let typedAt = 0
const isField = (element) => element?.matches?.(':read-write, select')
export const isTyping = () => isField(document.activeElement) && performance.now() - typedAt < TYPING_MS

// When the present selection was begun: the key or the finger went down, the pointer came to rest, or the direction was
// first seen.
let begunAt = 0
let isOwn = false // Voxen clicks for somebody who cannot

function act(what, since = performance.now()) {
  begunAt = since
  isOwn = true
  what()
  isOwn = false
}

const fingers = new Set()

// Every finger and the mouse have a pointerId. A click of a screen reader has one that never went down, so it begins now.
// Older browsers give a click none, and then the last one that went down counts.
const downAt = {}
const listenToClicks = () =>
  listen({
    pointerdown({ pointerId }) {
      fingers.add(pointerId)
      downAt[pointerId] = downAt[undefined] = performance.now()
    },
    pointerup: ({ pointerId }) => fingers.delete(pointerId),
    pointercancel: ({ pointerId }) => fingers.delete(pointerId),
    click({ pointerId }) {
      if (isOwn) return
      begunAt = downAt[pointerId] ?? performance.now()
      delete downAt[pointerId]
    },
  })

// For what comes up by itself. Whatever was begun within its first second was meant for what was there before: a hand
// shakes, or was a little late.
export const SETTLED_MS = 1000
export const isMeantFor = (shownAt, since = begunAt) => since >= shownAt + SETTLED_MS
export const isSelecting = () => fingers.size > 0 || progress.sensor > 0 || progress.pointer > 0 || isBlinking()

function send(command, since) {
  if (command === 'BACK' || !isTyping()) act(() => toTop(command), since)
  scanLater() // time to look, after every press and every change
}

const SHAKING_MS = 250 // two presses within this time are one, from a shaking hand
let pressedAt = -SHAKING_MS

function press() {
  const now = performance.now()
  if (now - pressedAt >= SHAKING_MS) send('PRESS')
  pressedAt = now
}

function scanLater() {
  clearTimeout(nextStep)
  if (scanning && !closed) nextStep = setTimeout(() => (document.hidden ? scanLater() : send('STEP')), settings.get().scanMs)
}

// The latest one gets all commands until it gives the input back by calling the returned function.
export function takeInput(layer, isDialog) {
  const layers = isDialog ? dialogs : screens
  layers.push(layer)
  isNew = true
  scanLater()
  return () => {
    layers.splice(layers.lastIndexOf(layer), 1)
    isNew = true
    toTop('HERE')
  }
}

export const showFocus = () => toTop('HERE')

export function startInput(mode) {
  fingers.clear()
  closed = false
  scanning = modes[mode].scanning
  hasToShow()
  scanLater()
  showRing(mode !== 'touch')
  const stops = [
    listenToClicks(),
    listenToKeys(),
    mode === 'switch' ? listenToSwitch(press) : watchPointer(act, (now) => showProgress('pointer', now), showRing, () => mode === 'touch' && itWorks()),
    ...(sources[mode] ? [listenToSensor(mode)] : []),
  ]
  return () => stops.forEach((stop) => stop())
}

// styles.css draws both on the focused tile: the ring that says "you are here", and how far the selection is, 0 to 1.
const showRing = (visible) => document.documentElement.toggleAttribute('data-ring', visible)
const progress = { sensor: 0, pointer: 0 } // both can be used at the same time
function showProgress(by, now) {
  progress[by] = now
  document.documentElement.style.setProperty('--progress', Math.max(progress.sensor, progress.pointer))
}

function listenToSensor(mode) {
  const options = () => settings.get()[mode]
  const engine = createEngine(options)
  let silence

  function report(direction, time = performance.now(), duration = 0) {
    if (document.hidden) direction = 'NONE'
    if (scanning && closed !== (direction === 'CLOSED')) {
      closed = direction === 'CLOSED'
      scanLater()
    }
    const pressed = sources[mode].camera && direction === 'BLINK'
    const heard = DIRECTIONS.includes(direction) || pressed || direction === 'CLOSED'
    if (heard) {
      signal.set(true)
      waitForSilence()
    }
    if (isNew) engine.forget()
    isNew = false
    const { command, progress, begunAt } = engine(DIRECTIONS.includes(direction) ? direction : 'NONE', time)
    showProgress('sensor', progress)
    if (!command && !pressed) return
    // The first command of a new input only shows that it works, see KeepMode.jsx.
    if (settings.get().before && !works.get()) {
      itWorks()
      engine.forget() // reading the question is not an answer yet, also if the middle selects
    } else send(pressed ? (scanning ? 'PRESS' : 'SELECT') : command, pressed ? time - duration : begunAt)
  }

  function waitForSilence() {
    clearTimeout(silence)
    silence = setTimeout(() => {
      signal.set(false)
      report('NONE')
    }, SILENT_MS)
  }

  waitForSilence()
  const stop = sources[mode].start(report, options)
  return () => {
    stop()
    clearTimeout(silence)
    signal.set(true)
    showProgress('sensor', 0)
  }
}

// The keyboard works in every mode, so that a helper can always take over. A screen that wants a key for itself
// catches it first (addEventListener with capture: true) and calls preventDefault().
function listenToKeys() {
  const onField = ({ target }) => isField(target) && (typedAt = performance.now())

  function onKeyDown(event) {
    onField(event)
    if (event.key === 'Tab') showRing(true)
    const command = KEYS[event.key]
    if (!command || event.defaultPrevented || event.ctrlKey || event.altKey || event.metaKey) return
    if (isField(event.target) && command !== 'BACK') return
    event.preventDefault()
    showRing(true)
    if (event.repeat && (command === 'SELECT' || command === 'BACK')) return // holding the key down counts once
    if (command !== 'SELECT') {
      if (command !== 'BACK' && settings.get().mode === 'touch') itWorks() // the arrow keys belong to it
      send(command)
    } else if (scanning) press()
    else send('SELECT')
  }
  // Otherwise the space bar would click the focused button a second time.
  const onKeyUp = (event) => event.key === ' ' && !isField(event.target) && event.preventDefault()

  addEventListener('focusin', onField)
  addEventListener('keydown', onKeyDown)
  addEventListener('keyup', onKeyUp)
  return () => {
    removeEventListener('focusin', onField)
    removeEventListener('keydown', onKeyDown)
    removeEventListener('keyup', onKeyUp)
  }
}
