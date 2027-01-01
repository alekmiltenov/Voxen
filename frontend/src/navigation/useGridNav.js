import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { isTyping, showFocus, takeInput } from '../input/input.js'
import { modes } from '../input/sources.js'
import { useSettings } from '../settings.js'
import { sayLabel } from '../talk/speak.js'
import { move, pick, scan, settle, TURNS, usable } from './grid.js'

const lessMotion = matchMedia('(prefers-reduced-motion: reduce)')

function flash(element) {
  if (!lessMotion.matches) element.animate([{ backgroundColor: 'var(--amber)' }, {}], 300)
}

// Makes a screen work with every kind of input. The screen describes rows of items { id, run, disabled }: run is what
// happens when the item is selected. In return it gets
//   tile(id)   the properties for the button of this item
//   place(id)  moves the focus there
// The screen that was opened last gets all input, until it closes. A dialog keeps it, also if another screen opens behind.
// onBack is what BACK does.
export function useGridNav(rows, { start, onBack, isDialog = false } = {}) {
  const { mode, speakFocus } = useSettings()
  const [saved, setFocus] = useState({ id: start })
  const elements = useRef(new Map())
  const reachable = usable(rows)
  const focus = settle(reachable, saved)
  // Keeps the place as well: when the item disappears the focus stays near, and it does not jump back when it returns.
  if (focus.id !== saved.id || focus.row !== saved.row || focus.col !== saved.col) setFocus(focus)

  const onCommand = useEffectEvent((command) => {
    if (command === 'BACK') return onBack?.()
    const element = elements.current.get(focus.id)
    if (!element) return
    const row = command === 'PRESS' && pick(reachable, focus)
    if (command === 'HERE') {
      if (isTyping()) return
      element.focus()
      if (speakFocus) sayLabel(element.ariaLabel ?? element.innerText)
    } else if (row) setFocus(row)
    else if (command === 'PRESS' || command === 'SELECT') element.click()
    else if (command === 'STEP') setFocus(scan(reachable, focus))
    else {
      const span = (id) => {
        const { left, right } = elements.current.get(id).getBoundingClientRect()
        return [left, right]
      }
      setFocus(move(reachable, focus, command, span))
    }
  })
  useEffect(() => takeInput((command) => onCommand(command), isDialog), [isDialog])
  // The label counts too: the next words arrive after the focus is already there.
  const label = rows.flat().find(({ id }) => id === focus.id)?.label
  useEffect(() => showFocus(), [focus.id, focus.picked, label])

  function here(id) {
    if (!modes[mode].scanning || focus.picked) return id === focus.id ? 'item' : undefined
    return reachable[focus.row]?.some((item) => item.id === id) ? 'row' : undefined
  }

  return {
    tile(id) {
      const { run, disabled = false } = rows.flat().find((item) => item.id === id)
      return {
        disabled,
        'data-here': here(id),
        ref(element) {
          elements.current.set(id, element)
          return () => elements.current.delete(id)
        },
        onFocus: () => id !== focus.id && setFocus({ id, picked: true }),
        onClick(event) {
          flash(event.currentTarget)
          setFocus(settle(reachable, { id, picked: true, turns: TURNS }))
          run(event)
        },
      }
    },
    place: (id) => setFocus((now) => ({ ...now, id, picked: false, turns: 0 })),
  }
}
