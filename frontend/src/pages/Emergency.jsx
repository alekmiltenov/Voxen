import { TriangleAlert } from 'lucide-react'
import { useState } from 'react'
import { MessageBar } from '../components/MessageBar.jsx'
import { Screen } from '../components/Screen.jsx'
import { Rows } from '../components/Tile.jsx'
import { LAST, useScreen } from '../navigation/useScreen.js'
import { post } from '../server.js'
import { speak, unsaid } from '../talk/speak.js'

export default function Emergency() {
  const [isSending, setIsSending] = useState(false)
  const [result, setResult] = useState('')
  const [note, setNote] = useState('')

  async function send() {
    if (isSending) return
    setIsSending(true)
    setResult('')
    speak('Help! I need help!', setNote) // nothing may cover the result
    try {
      const { message } = await post('emergency')
      setResult(message ?? 'The server did not say whether the alert was sent.')
    } catch (error) {
      // Without a clear answer nobody knows: it may have gone out before the connection to the server or to Twilio broke.
      const known = error.status && error.status !== 504 ? 'The alert was NOT sent.' : 'It is NOT certain that the alert was sent.'
      setResult(`${known} Call for help out loud. Reason: ${error.message}`)
      unsaid.set({ text: `${known} Call for help out loud.`, why: error.message.replace(/\.$/, ''), isAlert: true }) // on every screen
    }
    setIsSending(false)
  }

  const rows = [[{ id: 'send', label: isSending ? 'Sending…' : 'Send the alert', icon: TriangleAlert, tone: 'danger', run: send }]]
  const nav = useScreen(rows, { back: LAST })
  return (
    <Screen title="Emergency" note={note} nav={nav}>
      <MessageBar text={result} placeholder="This calls for help with a text message" />
      <Rows rows={rows} nav={nav} />
    </Screen>
  )
}
