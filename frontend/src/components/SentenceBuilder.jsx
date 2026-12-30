import { Delete, Eraser, Keyboard, Undo2 } from 'lucide-react'
import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { inRows, useColumns, useScreen } from '../navigation/useScreen.js'
import { useStore } from '../store.js'
import { message } from '../talk/message.js'
import { useSuggestions } from '../talk/suggest.js'
import { addWord, deleteWord } from '../talk/text.js'
import { MessageBar } from './MessageBar.jsx'
import { Screen } from './Screen.jsx'
import { Rows } from './Tile.jsx'

// Makes a sentence out of suggested words. main is what to do with it: { label, icon, run(text) }.
export function SentenceBuilder({ title, main, back }) {
  const navigate = useNavigate()
  const text = useStore(message)
  const [cleared, setCleared] = useState('')
  const isEmpty = !text.trim()
  const count = isEmpty ? 12 : 8
  const { list, isBasic } = useSuggestions(text, count)
  const startColumns = useColumns(4, 3, 2)
  const wordColumns = useColumns(4, 2, 2)

  // The next step is nearly always another word.
  function change(next) {
    message.set(next)
    nav.place('word0')
  }

  const actions = [
    { id: 'main', label: main.label, icon: main.icon, tone: 'primary', disabled: isEmpty, run: () => main.run(text.trim()) },
    { id: 'delete', label: 'Delete word', icon: Delete, disabled: isEmpty, run: () => (deleteWord(text) ? message.set(deleteWord(text)) : change('')) },
    isEmpty && cleared
      ? { id: 'clear', label: 'Undo', icon: Undo2, run: () => change(cleared) }
      : { id: 'clear', label: 'Clear', icon: Eraser, disabled: isEmpty, run: () => (setCleared(text), change('')) },
    { id: 'keyboard', label: 'Keyboard', icon: Keyboard, run: () => navigate('/keyboard') },
  ]
  // While the next words are on their way the tiles stay where they are, but do nothing.
  const words = Array.from({ length: count }, (_, i) => ({
    id: `word${i}`,
    label: list[i],
    run: () => list[i] && change(addWord(text, list[i])),
  }))
  const actionRows = inRows(actions, useColumns(4, 4, 2))
  const wordRows = inRows(words, isEmpty ? startColumns : wordColumns)
  const nav = useScreen([...actionRows, ...wordRows], { back, start: 'word0' })

  return (
    <Screen title={title} nav={nav} note={isBasic ? 'Basic suggestions' : ''}>
      <MessageBar text={text} placeholder="Choose a word to begin" />
      <div className="actions"><Rows rows={actionRows} nav={nav} /></div>
      <Rows rows={wordRows} nav={nav} />
    </Screen>
  )
}
