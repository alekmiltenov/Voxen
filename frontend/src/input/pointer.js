import { settings } from '../settings.js'
import { LONGEST_GAP_MS } from './engine.js'

// All listeners at once, before the page sees the event. Returns a function that removes them.
export function listen(handlers) {
  const each = (change) => Object.entries(handlers).forEach(([type, handler]) => window[change](type, handler, true))
  each('addEventListener')
  return () => each('removeEventListener')
}

// Browsers also report a movement when the page moves under a pointer that lies still.
function createMovement() {
  let x, y
  return (event) => {
    const moved = x !== undefined && (event.clientX !== x || event.clientY !== y)
    x = event.clientX
    y = event.clientY
    return moved
  }
}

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
  let place = [0, 0] // of the pointer
  let done = null // where it was selected last
  let frame
  let isFinger = false

  // The pointer has to leave this place first, and also the tile that has come up there since then.
  function isStillThere([x, y], next) {
    const { box, place } = done
    if (x >= box.left && x <= box.right && y >= box.top && y <= box.bottom) return true
    return !!next && next === document.elementFromPoint(...place)?.closest('button')
  }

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
    done = { box: target.getBoundingClientRect(), place }
    leave()
    act(() => target.click(), since)
  }

  // Not on a button: "Yes, keep it" appears then, and would get the click that was meant for this button.
  const noticeUse = ({ target }) => target.closest('button') || onUse()

  const stop = listen({
    pointermove: (event) => {
      if (!hasMoved(event)) return
      noticeUse(event)
      if (!settings.get().rest || event.pointerType !== 'mouse') return
      const now = [event.clientX, event.clientY]
      const next = event.target.closest('button:not(:disabled)')
      if (done && isStillThere(now, next)) return
      done = null
      place = now
      if (next === tile) return
      leave()
      if (!next) return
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
    pointerout: (event) => !event.relatedTarget && leave(),
    visibilitychange: () => document.hidden && leave(),
  })
  return () => {
    leave()
    stop()
  }
}
