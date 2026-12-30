import { MessageSquarePlus, PenLine, RotateCcw, Send, Undo2, Volume2 } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Screen } from '../components/Screen.jsx'
import { SentenceBuilder } from '../components/SentenceBuilder.jsx'
import { Rows } from '../components/Tile.jsx'
import { inRows, useColumns, useScreen } from '../navigation/useScreen.js'
import { health } from '../server.js'
import { useStore } from '../store.js'
import { chat, nothing, send, tryAgain } from '../talk/chat.js'
import { message } from '../talk/message.js'
import { speak } from '../talk/speak.js'

// What stands below the messages.
function remarkOn({ messages, isWaiting, error }, server) {
  if (isWaiting) return 'Waiting for the answer…'
  if (server && !server.chat) return 'AI chat is not set up yet. It needs a GROQ_API_KEY in the file .env'
  if (error || messages.length) return error
  return server ? 'Say something to the AI' : 'AI chat needs the Voxen server and the internet'
}

function Conversation({ talk }) {
  const { messages } = talk
  const remark = remarkOn(talk, useStore(health))
  const box = useRef(null)
  useEffect(() => {
    box.current.scrollTop = 0 // the end, also for somebody who had scrolled up
  }, [messages, remark])
  return (
    <div className="chat" role="log" ref={box}>
      <div>
        {messages.map(({ role, text }, i) => <p key={i} data-role={role}>{text}</p>)}
        {remark && <p>{remark}</p>}
      </div>
    </div>
  )
}

export default function AIChat() {
  const navigate = useNavigate()
  const talk = useStore(chat)
  const { messages, replies = [], isWaiting, isUnread, error } = talk
  const [cleared, setCleared] = useState(null)
  const answer = messages.findLast(({ role }) => role === 'assistant')?.text

  useEffect(() => {
    if (!isUnread) return
    speak(answer, () => {}) // it is on the screen anyway
    chat.set({ ...chat.get(), isUnread: false })
  }, [isUnread, answer])

  function startAgain() {
    setCleared(talk)
    chat.set(nothing)
  }

  // While the answer is on its way the tiles stay where they are, but do nothing.
  const waiting = [0, 1, 2, 3].map((i) => ({ id: `reply${i}`, label: '…', run() {} }))
  const again = { id: 'again', label: 'Try again', icon: RotateCcw, tone: 'primary', run: tryAgain }
  const next = isWaiting ? waiting : error ? [again] : replies.map((text, i) => ({ id: `reply${i}`, label: text, run: () => send(text) }))
  const actions = [
    { id: 'write', label: 'Write', icon: PenLine, tone: error ? undefined : 'primary', run: () => navigate('/ai-chat/write') },
    { id: 'hear', label: 'Hear it again', icon: Volume2, disabled: !answer, run: () => speak(answer) },
    !messages.length && cleared
      ? { id: 'new', label: 'Undo', icon: Undo2, run: () => chat.set(cleared) }
      : { id: 'new', label: 'New conversation', icon: MessageSquarePlus, disabled: !messages.length || isWaiting, run: startAgain },
  ]
  const rows = [...inRows(next, useColumns(4, 2, 2)), ...inRows(actions, useColumns(3, 2, 2))]
  const nav = useScreen(rows)
  return (
    <Screen title="AI chat" note="Answers come from an AI on the internet and can be wrong" nav={nav}>
      <Conversation talk={talk} />
      <Rows rows={rows} nav={nav} />
    </Screen>
  )
}

export function WriteToAI() {
  const navigate = useNavigate()
  function run(text) {
    send(text)
    message.set('')
    navigate('/ai-chat')
  }
  return <SentenceBuilder title="Write to the AI" main={{ label: 'Send', icon: Send, run }} back="/ai-chat" />
}
