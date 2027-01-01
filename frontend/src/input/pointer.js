import { settings } from '../settings.js'
import { LONGEST_GAP_MS } from './engine.js'

// All listeners at once, before the page sees the event. Returns a function that removes them.
export function listen(handlers) {
  const each = (change) => Object.entries(handlers).forEach(([type, handler]) => window[change](type, handler, true))
  each('addEventListener')
  return () => each('removeEventListener')
}

// Gives the place where the mouse was before, if it has moved. Browsers also report a movement when the page moves under
// a mouse that lies still. A finger has its own place and says nothing about the mouse.
function createMovement() {
  let last
  return ({ pointerType, clientX: x, clientY: y }) => {
    if (pointerType !== 'mouse') return null
    const before = last
    last = [x, y]
    return before && (before[0] !== x || before[1] !== y) ? before : null
  }
}

const isInside = ([x, y], { left, right, top, bottom }) => x >= left && x <= right && y >= top && y <= bottom

let byHand = false // a helper uses the settings with a finger. Kept while another input is tried
let tapped = false // the last button was chosen with a finger, not by a sensor or a key

// Many switches act as a mouse button, or are a touch anywhere on the screen, so every click is a press. Only controls
// marked data-direct can be clicked, so that a helper can always get to the settings. But a mouse that has not moved
// since the screen opened is a switch there too, and a tap unless the settings were opened with a finger: nobody can
// get stuck in the settings.
export function listenToSwitch(press) {
  const hasMoved = createMovement()
  let movedOn // the screen where the mouse was moved last
  let isPress = false
  // While the switch is tried after another input, a finger means the button it touches: "No, go back" is never a press.
  const isTried = () => !!settings.get().before && JSON.parse(settings.get().before).mode !== 'switch'
  if (isTried()) byHand = tapped

  // A press has had its effect. What the browser makes of it afterwards must not have another one.
  const swallow = (event) => {
    if (!isPress || !event.isTrusted) return // not trusted: click() in useGridNav, the effect itself
    event.preventDefault()
    event.stopPropagation()
  }
  return listen({
    pointermove: (event) => hasMoved(event) && (movedOn = location.href),
    pointerdown: (event) => {
      const direct = event.target.closest('button, input, textarea, select, label')?.closest('[data-direct]')
      byHand = !!direct?.closest('.header') || (byHand && location.hash.startsWith('#/settings'))
      isPress = !direct || (event.pointerType === 'mouse' ? movedOn !== location.href : !byHand && !isTried())
      if (isPress && event.isPrimary) press()
    },
    mousedown: swallow,
    contextmenu: swallow,
    click: swallow,
  })
}

// Someone with a head mouse can point but not click. Resting the pointer on a tile selects it, if the settings say so.
export function watchPointer(act, showProgress, showRing, onUse) {
  const hasMoved = createMovement()
  let tile = null
  let frame
  let isFinger = false

  function leave() {
    if (!tile) return
    tile = null
    cancelAnimationFrame(frame)
    showProgress(0)
  }

  function rest(since, before = since, rested = 0) {
    // Another screen has opened, maybe on top. Not where the pointer is: the focus can scroll the tile away from there.
    const { left, right, top, bottom } = tile.getBoundingClientRect()
    if (!tile.contains(document.elementFromPoint((left + right) / 2, (top + bottom) / 2))) return leave()
    const now = performance.now()
    rested += Math.min(now - before, LONGEST_GAP_MS)
    const progress = Math.min(rested / settings.get().restMs, 1)
    showProgress(progress)
    if (progress < 1) return (frame = requestAnimationFrame(() => rest(since, now, rested)))
    const target = tile
    leave()
    act(() => target.click(), since)
  }

  // Not on a button: "Yes, keep it" appears then, and would get the click that was meant for this button.
  const noticeUse = ({ target }) => target.closest('button') || onUse()

  const stop = listen({
    pointermove: (event) => {
      const before = hasMoved(event)
      if (!before) return
      noticeUse(event)
      if (!settings.get().rest) return
      const next = event.target.closest('button:not(:disabled)')
      if (next === tile) return
      leave()
      // It has to come from outside. Otherwise the tile was selected already, or has come up under the pointer.
      if (!next || isInside(before, next.getBoundingClientRect())) return
      tile = next
      showRing(true)
      tile.focus()
      rest(performance.now())
    },
    // Whoever clicks or touches does not need the ring.
    click: (event) => (tapped = isFinger && event.isTrusted),
    pointerdown: (event) => {
      isFinger = event.pointerType !== 'mouse'
      if (isFinger) noticeUse(event) // a mouse button that is pressed without moving can be a switch
      leave()
      if (settings.get().mode === 'touch') showRing(false)
    },
    pointerout: (event) => {
      if (event.relatedTarget || event.pointerType !== 'mouse') return
      leave()
      hasMoved({ pointerType: 'mouse' }) // out of the window, so that the next place is a new one
    },
    wheel: leave,
    visibilitychange: () => document.hidden && leave(),
  })
  return () => {
    leave()
    stop()
  }
}
