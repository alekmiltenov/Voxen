import { useSyncExternalStore } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { alarm } from '../emergency/alarm.js'
import { useSettings } from '../settings.js'
import { useGridNav } from './useGridNav.js'

// useGridNav with the header that every screen has: Back, the settings and Help. Give the result to <Screen>.
//   back   where Back goes. LAST is the screen that was open before
//   start  the item that has the focus first, usually the first one
export const LAST = -1

export function useScreen(rows, { back = '/', start = rows[0]?.[0]?.id, isHome = false } = {}) {
  const navigate = useNavigate()
  const { pathname } = useLocation()
  const goBack = () => navigate(back === LAST && !window.history.state?.idx ? '/' : back)
  const open = (path) => () => navigate(path, { replace: pathname.startsWith(path) })
  const { mode, ...values } = useSettings()
  const openSettings = open(values[mode]?.points ? '/settings/calibration' : '/settings')
  const header = [{ id: 'back', run: goBack }, { id: 'settings', run: openSettings }, { id: 'help', run: alarm.start }]
  const nav = useGridNav(isHome ? rows : [header, ...rows], { start, onBack: isHome ? undefined : goBack })
  return { ...nav, isHome, openSettings }
}

// How many tiles fit into a row: on a laptop or a lying tablet, on a standing tablet, and on a phone.
const phone = matchMedia('(max-width: 600px)')
const standing = matchMedia('(orientation: portrait)')

function subscribe(listener) {
  const queries = [phone, standing]
  queries.forEach((query) => query.addEventListener('change', listener))
  return () => queries.forEach((query) => query.removeEventListener('change', listener))
}

export const useColumns = (onLaptop, onTablet, onPhone) =>
  useSyncExternalStore(subscribe, () => (phone.matches ? onPhone : standing.matches ? onTablet : onLaptop))

export const inRows = (items, columns) =>
  Array.from({ length: Math.ceil(items.length / columns) }, (_, row) => items.slice(row * columns, (row + 1) * columns))
