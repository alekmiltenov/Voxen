import { settings } from '../settings.js'
import { LONGEST_GAP_MS } from './engine.js'

// All listeners at once, before the page sees the event. Returns a function that removes them.
function listen(handlers) {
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

// Many switches act as a mouse button, or are a touch anywhere on the screen, so every click is a press. Only controls
// marked data-direct can be clicked, so that a helper can always get to the settings. But a mouse that has not moved
// since the screen opened is a switch there too: nobody can get stuck in the settings.
export function listenToSwitch(press) {
  const hasMoved = createMovement()
  let movedOn // the screen where the mouse was moved last
  let isPress = false

  // A press has had its effect. What the browser makes of it afterwards must not have another one.
  const swallow = (event) => {
    if (!isPress || !event.isTrusted) return // not trusted: click() in useGridNav, the effect itself
    event.preventDefault()
    event.stopPropagation()
  }
  return listen({
    pointermove: (event) => hasMoved(event) && (movedOn = location.href),
    pointerdown: (event) => {
      const control = event.target.closest('button, input, textarea, select, label')
      isPress = !control?.closest('[data-direct]') || (event.pointerType === 'mouse' && movedOn !== location.href)
      if (isPress && event.isPrimary) press()
    },
    mousedown: swallow,
    contextmenu: swallow,
    click: swallow,
  })
}

// Someone with a head mouse can point but not click. Resting the pointer on a tile selects it, if the settings say so.
export function watchPointer(showProgress, showRing, onUse) {
  const hasMoved = createMovement()
  let tile = null
  let done = null // where it was selected last: the pointer has to leave this place first
  let frame

  function leave() {
    if (!tile) return
    tile = null
    cancelAnimationFrame(frame)
    showProgress(0)
  }

  function rest(before, rested) {
    if (!tile.isConnected) return leave() // another screen has opened
    const now = performance.now()
    rested += Math.min(now - before, LONGEST_GAP_MS)
    const progress = Math.min(rested / settings.get().restMs, 1)
    showProgress(progress)
    if (progress < 1) return (frame = requestAnimationFrame(() => rest(now, rested)))
    const target = tile
    done = target.getBoundingClientRect()
    leave()
    target.click()
  }

  const stop = listen({
    pointermove: (event) => {
      if (!hasMoved(event)) return
      onUse()
      if (!settings.get().rest || event.pointerType !== 'mouse') return
      const { clientX: x, clientY: y } = event
      if (done && x >= done.left && x <= done.right && y >= done.top && y <= done.bottom) return
      done = null
      const next = event.target.closest('button:not(:disabled)')
      if (next === tile) return
      leave()
      if (!next) return
      tile = next
      showRing(true)
      tile.focus()
      rest(performance.now(), 0)
    },
    // Whoever clicks or touches does not need the ring.
    pointerdown: ({ pointerType }) => {
      if (pointerType !== 'mouse') onUse() // a mouse button that is pressed without moving can be a switch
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
