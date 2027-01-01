import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Navigate, useLocation, useNavigate } from 'react-router-dom'
import { useGridNav } from '../navigation/useGridNav.js'
import Keyboard from '../pages/Keyboard.jsx'
import { message } from '../talk/message.js'
import { split } from '../talk/text.js'

// Keyboard, Pain and AIChat are not rewritten yet. This folder makes them work with every input, by finding their
// buttons on the screen, and with the new server. Delete it together with the last of them.

function rowsOnScreen(buttons) {
  const rows = []
  const places = buttons.map((button) => ({ button, box: button.getBoundingClientRect() }))
  for (const place of places.sort((a, b) => a.box.top - b.box.top)) {
    const row = rows.at(-1)
    if (row && (place.box.top + place.box.bottom) / 2 < row[0].box.bottom) row.push(place)
    else rows.push([place])
  }
  return rows.map((row) => row.sort((a, b) => a.box.left - b.box.left).map(({ button }) => ({ id: button, disabled: button.disabled })))
}

export function Legacy({ children }) {
  const navigate = useNavigate()
  const page = useRef(null)
  const [rows, setRows] = useState([])
  const nav = useGridNav(rows, { onBack: () => navigate(window.history.state?.idx ? -1 : '/') })

  useEffect(() => {
    const read = () => setRows(rowsOnScreen([...page.current.querySelectorAll('button')]))
    const observer = new MutationObserver(read)
    observer.observe(page.current, { childList: true, subtree: true, attributeFilter: ['disabled'] })
    read()
    return () => observer.disconnect()
  }, [])

  useLayoutEffect(() => {
    const cleanups = rows.flat().map(({ id: button }) => {
      const { ref, onFocus, 'data-here': here } = nav.tile(button)
      button.onfocus = onFocus
      if (here) button.dataset.here = here
      else delete button.dataset.here
      return ref(button)
    })
    return () => cleanups.forEach((cleanup) => cleanup())
  })
  return <div className="legacy" ref={page}>{children}</div>
}

// The old keyboard gets its words from the page that opens it, and hands them to /compose.
export function OldKeyboard() {
  const { state } = useLocation()
  const { words } = split(`${message.get()} `)
  if (!state) return <Navigate to="/keyboard" replace state={{ words, returnTo: '/speak' }} />
  return <Legacy><Keyboard /></Legacy>
}

export function OldCompose() {
  const { words = [], history } = useLocation().state ?? {}
  useEffect(() => {
    if (!history) message.set(words.length ? `${words.join(' ')} ` : '')
  })
  return history ? <Navigate to="/ai-chat" replace state={{ words, history }} /> : <Navigate to="/speak" replace />
}

export const DwellButton = ({ hoverBg: _, ...button }) => <button type="button" {...button} />
export const GazeIndicator = () => null
