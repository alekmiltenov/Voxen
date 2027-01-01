import { useState } from 'react'
import { inRows, useColumns, useScreen } from '../navigation/useScreen.js'
import { speak } from '../talk/speak.js'
import { MessageBar } from './MessageBar.jsx'
import { Screen } from './Screen.jsx'
import { Rows } from './Tile.jsx'

// Tiles that speak a whole sentence at once: { label, say, icon }. It is also shown large, for people who do not hear it.
export function PhraseBoard({ title, phrases }) {
  const [said, setSaid] = useState('')
  const columns = useColumns(3, 2, 2)
  const items = phrases.map(({ say, ...look }, i) => ({
    id: `phrase${i}`,
    ...look,
    run() {
      setSaid(say)
      speak(say)
    },
  }))
  const rows = inRows(items, columns)
  const nav = useScreen(rows)
  return (
    <Screen title={title} nav={nav}>
      <MessageBar text={said} placeholder="Choose what to say" />
      <Rows rows={rows} nav={nav} />
    </Screen>
  )
}
