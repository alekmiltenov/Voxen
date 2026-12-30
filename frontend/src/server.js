import { createStore } from './store.js'

// People must be able to talk without the server. Only this file knows whether it is there.
export const health = createStore(null) // the answer of /api/health, or null while the server is away

const LONGEST_PAUSE_MS = 15000
let pause = 1000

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

export async function findServer() {
  try {
    const answer = await request('health', { signal: AbortSignal.timeout(3000) })
    // On a web host the file public/api/health answers. There is no server to wait for.
    if (answer.demo) return
    pause = 1000
    health.set(answer)
  } catch {
    setTimeout(findServer, pause)
    pause = Math.min(pause * 2, LONGEST_PAUSE_MS)
  }
}

function lost() {
  if (!health.get()) return
  health.set(null)
  setTimeout(findServer, pause)
}

// A socket that comes back by itself. onMessage gets null when the connection is lost.
export function listen(path, onMessage) {
  let socket = null
  const open = () => {
    if (socket || !health.get()) return
    socket = new WebSocket(new URL(path, location.href.replace(/^http/, 'ws')))
    socket.onmessage = (event) => onMessage(JSON.parse(event.data))
    socket.onclose = () => {
      socket = null
      onMessage(null)
      lost()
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
      if (socket) socket.onclose = null
      socket?.close()
    },
  }
}
