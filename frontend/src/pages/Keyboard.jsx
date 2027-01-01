import { Delete, Volume2 } from 'lucide-react'
import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { MessageBar } from '../components/MessageBar.jsx'
import { Screen } from '../components/Screen.jsx'
import { Rows } from '../components/Tile.jsx'
import { useClear } from '../components/useClear.js'
import { modes } from '../input/sources.js'
import { inRows, LAST, useColumns, useScreen } from '../navigation/useScreen.js'
import { settings } from '../settings.js'
import { useStore } from '../store.js'
import { message } from '../talk/message.js'
import { speak } from '../talk/speak.js'
import { learn } from '../talk/spoken.js'
import { useSuggestions } from '../talk/suggest.js'
import { addWord, deleteWord, typeKey } from '../talk/text.js'

const LETTERS = [
  'Q', 'W', 'E', 'R', 'T', 'Y', 'U', 'I', 'O', 'P',
  'A', 'S', 'D', 'F', 'G', 'H', 'J', 'K', 'L', "'",
  'Z', 'X', 'C', 'V', 'B', 'N', 'M', ',', '.', '?',
]

const NUMBERS = [
  '1', '2', '3', '4', '5', '6', '7', '8', '9', '0',
  '.', ',', '?', '!', "'", '-', ':', '/', '(', ')',
]

const KEY_NAMES = { "'": 'Apostrophe', ',': 'Comma', '.': 'Full stop', '?': 'Question mark', '!': 'Exclamation mark', '-': 'Dash', ':': 'Colon', '/': 'Slash', '(': 'Open bracket', ')': 'Close bracket' }

export default function Keyboard() {
  const text = useStore(message)
  const [numbers, setNumbers] = useState(false)
  const root = useRef(null)
  const { list, isBasic, loading } = useSuggestions(text, 4)
  const keyColumns = useColumns(10, 5, 4)
  const suggestionColumns = useColumns(4, 4, 2)
  const actionColumns = useColumns(6, 3, 2)
  const isEmpty = !text.trim()

  const type = (key) => message.set(typeKey(text, key))

  function say() {
    const trimmed = text.trim()
    if (!trimmed) return
    speak(trimmed)
    learn(trimmed)
  }

  const isCovered = () => !!root.current?.closest('[inert]')
  const isScanning = () => !!modes[settings.get().mode].scanning

  const onKeyDown = useEffectEvent((event) => {
    if (isCovered() || event.ctrlKey || event.metaKey || event.altKey) return
    if (event.key === 'Backspace') {
      event.preventDefault()
      message.set(text.slice(0, -1))
    } else if (event.key === ' ' && !isScanning()) {
      event.preventDefault()
      type(' ')
    } else if (event.key.length === 1 && event.key !== ' ') {
      event.preventDefault()
      type(event.key)
    }
  })

  const onKeyUp = useEffectEvent((event) => {
    if (!isCovered() && event.key === ' ' && !isScanning()) event.preventDefault()
  })

  const onPaste = useEffectEvent((event) => {
    if (isCovered()) return
    const pasted = event.clipboardData?.getData('text')?.replace(/\s+/g, ' ').trim()
    if (!pasted) return
    event.preventDefault()
    message.set(text ? `${text}${text.endsWith(' ') ? '' : ' '}${pasted}` : pasted)
  })

  useEffect(() => {
    addEventListener('keydown', onKeyDown, true)
    addEventListener('keyup', onKeyUp, true)
    addEventListener('paste', onPaste)
    return () => {
      removeEventListener('keydown', onKeyDown, true)
      removeEventListener('keyup', onKeyUp, true)
      removeEventListener('paste', onPaste)
    }
  }, [])

  const suggestions = Array.from({ length: 4 }, (_, i) => ({
    id: `word${i}`,
    label: list[i] ?? '',
    disabled: !loading && !list[i],
    run: () => list[i] && message.set(addWord(text, list[i])),
  }))

  const keys = (numbers ? NUMBERS : LETTERS).map((key) => ({
    id: `key-${key}`,
    label: key,
    'data-key': '',
    'aria-label': KEY_NAMES[key],
    run: () => type(key.toLowerCase()),
  }))

  const actions = [
    { id: 'page', label: numbers ? 'Letters' : 'Numbers', run: () => setNumbers((on) => !on) },
    { id: 'space', label: 'Space', wide: keyColumns >= 10 || undefined, run: () => type(' ') },
    { id: 'delete', label: 'Delete', icon: Delete, 'aria-label': 'Delete letter', disabled: !text, run: () => message.set(text.slice(0, -1)) },
    { id: 'deleteWord', label: 'Delete word', disabled: isEmpty, run: () => message.set(deleteWord(text)) },
    useClear(text),
    { id: 'speak', label: 'Speak', icon: Volume2, tone: 'primary', disabled: isEmpty, run: say },
  ]

  const rows = [
    ...inRows(suggestions, suggestionColumns),
    ...inRows(keys, keyColumns),
    ...inRows(actions, actionColumns),
  ]
  const nav = useScreen(rows, { back: LAST, start: 'word0' })

  return (
    <Screen ref={root} title="Keyboard" nav={nav} note={isBasic ? 'Basic suggestions' : ''} className="keyboard">
      <MessageBar text={text} placeholder="Type a letter or choose a word" />
      <Rows rows={rows} nav={nav} />
    </Screen>
  )
}
