import { ChevronLeft, ChevronRight, Settings } from 'lucide-react'
import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { inRows, useColumns, useScreen } from '../navigation/useScreen.js'
import { speak } from '../talk/speak.js'
import { MessageBar } from './MessageBar.jsx'
import { Screen } from './Screen.jsx'
import { Rows } from './Tile.jsx'

// Tiles that speak a whole sentence at once: { label, say, icon }. It is also shown large, for people who do not hear it.
export function PhraseBoard({ title, phrases }) {
  const navigate = useNavigate()
  const [said, setSaid] = useState('')
  const [page, setPage] = useState(0)
  const columns = useColumns(3, 2, 2)
  const paged = phrases.length > 12
  const perPage = useColumns(9, 8, 8)
  const pages = paged ? Math.ceil(phrases.length / perPage) : 1
  const current = Math.min(page, pages - 1)
  const shown = paged ? phrases.slice(current * perPage, (current + 1) * perPage) : phrases

  const items = shown.map(({ say, ...look }, i) => ({
    id: `phrase${i}`,
    ...look,
    run() {
      setSaid(say)
      speak(say)
    },
  }))

  const pager = paged
    ? [[
        { id: 'prev', label: 'Previous', icon: ChevronLeft, disabled: current === 0, run: () => setPage(current - 1) },
        { id: 'next', label: 'Next', icon: ChevronRight, disabled: current >= pages - 1, run: () => setPage(current + 1) },
      ]]
    : []

  const rows = items.length
    ? [...inRows(items, columns), ...pager]
    : [[{ id: 'add-phrases', label: 'Add phrases in Settings', icon: Settings, run: () => navigate('/settings/phrases') }]]

  const nav = useScreen(rows)
  const note = paged ? `Page ${current + 1} of ${pages}` : ''

  return (
    <Screen title={title} nav={nav} note={note}>
      <MessageBar text={said} placeholder={items.length ? 'Choose what to say' : 'No phrases yet'} />
      <Rows rows={rows} nav={nav} />
    </Screen>
  )
}
