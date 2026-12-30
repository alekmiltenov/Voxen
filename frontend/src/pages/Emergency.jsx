import { TriangleAlert } from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import { MessageBar } from '../components/MessageBar.jsx'
import { Screen } from '../components/Screen.jsx'
import { Rows } from '../components/Tile.jsx'
import { alarm } from '../emergency/alarm.js'
import { useScreen } from '../navigation/useScreen.js'

// Somebody opened the address, by a bookmark or a link. That alone must not call for help, so it asks first.
export default function Emergency() {
  const navigate = useNavigate()
  function call() {
    navigate('/', { replace: true })
    alarm.start()
  }
  const rows = [[{ id: 'call', label: 'Yes, call for help', icon: TriangleAlert, tone: 'danger', run: call }]]
  const nav = useScreen(rows)
  return (
    <Screen title="Emergency" nav={nav}>
      <MessageBar text="Do you need help?" />
      <Rows rows={rows} nav={nav} />
    </Screen>
  )
}
