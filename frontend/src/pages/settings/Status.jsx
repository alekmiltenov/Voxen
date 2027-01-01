import { RefreshCw } from 'lucide-react'
import { useEffect } from 'react'
import { get, health } from '../../server.js'
import { useStore } from '../../store.js'
import { SettingsScreen } from './SettingsScreen.jsx'
import { describeStatus } from './statusInfo.js'

const POLL_MS = 3000

async function refreshHealth() {
  try {
    const answer = await get('health')
    if (!answer.demo) health.set(answer)
  } catch {
    // server.js already marks health as null when unreachable
  }
}

export function Status({ tabs }) {
  const info = useStore(health)
  const connected = info !== null

  useEffect(() => {
    refreshHealth()
  }, [])

  useEffect(() => {
    if (!connected) return
    const timer = setInterval(refreshHealth, POLL_MS)
    return () => clearInterval(timer)
  }, [connected])

  const cards = describeStatus(info).map(({ id, title, state, ok, detail }) => ({
    id,
    title,
    body: (
      <>
        <p className="status-state" data-ok={ok || undefined}>{state}</p>
        <p>{detail}</p>
      </>
    ),
    buttons: id === 'server'
      ? [{ id: 'refresh', label: 'Check again', icon: RefreshCw, run: refreshHealth }]
      : [],
  }))

  return <SettingsScreen tabs={tabs} cards={cards} />
}
