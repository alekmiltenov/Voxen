import { createStore } from './store.js'

// People must be able to talk without the server. Only this file knows whether it is there.
export const health = createStore(null) // the answer of /api/health, or null while the server is away

const PAUSE_MS = 1000
const LONGEST_PAUSE_MS = 15000
const longer = (pause) => Math.min(pause * 2, LONGEST_PAUSE_MS)

// Both throw an Error with a sentence that a person can read.
export const get = (path) => request(path)
export const post = (path, body) =>
  request(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })

async function request(path, options) {
  let response, data
  try {
    response = await fetch(`api/${path}`, { signal: AbortSignal.timeout(30000), ...options })
    data = await response.json()
  } catch (error) {
    if (error.name !== 'TimeoutError') lost()
    throw new Error('The Voxen server does not answer.')
  }
  if (response.ok) return data
  const detail = typeof data.detail === 'string' ? data.detail : `The Voxen server answered with error ${response.status}.`
  throw Object.assign(new Error(detail), { status: response.status })
}

export async function findServer(pause = PAUSE_MS) {
  try {
    const answer = await request('health', { signal: AbortSignal.timeout(3000) })
    // On a web host the file public/api/health answers. There is no server to wait for.
    if (!answer.demo) health.set(answer)
  } catch {
    setTimeout(findServer, pause, longer(pause))
  }
}

function lost() {
  if (!health.get()) return
  health.set(null)
  setTimeout(findServer, PAUSE_MS)
}

export const connect = (path) => new WebSocket(new URL(path, location.href.replace(/^http/, 'ws')))

// A socket that comes back by itself. onMessage gets null when the connection is lost.
export function listen(path, onMessage) {
  let socket = null
  let pause = PAUSE_MS
  let retry
  const open = () => {
    if (socket || !health.get()) return
    socket = connect(path)
    socket.onopen = () => (pause = PAUSE_MS)
    socket.onmessage = (event) => onMessage(JSON.parse(event.data))
    socket.onclose = () => {
      socket = null
      onMessage(null)
      get('health').catch(() => {}) // finds out whether the whole server is away
      retry = setTimeout(open, pause)
      pause = longer(pause)
    }
  }
  const forget = health.subscribe(open)
  open()
  return {
    send(data) {
      const ready = socket?.readyState === WebSocket.OPEN
      if (ready) socket.send(JSON.stringify(data))
      return ready
    },
    close() {
      forget()
      clearTimeout(retry)
      if (socket) socket.onclose = null
      socket?.close()
    },
  }
}
