import { get, post } from '../server.js'
import { learn } from '../talk/spoken.js'
import { suggest } from '../talk/suggest.js'

// What the old pages imported from api.js and InputControlContextV2.jsx.

export const apiGet = (path) => get(path.slice(1))

export async function apiPost(path, { words, message }) {
  if (path === '/actions/execute') return post('emergency')
  if (path === '/ai/chat') return post('chat', { messages: [{ role: 'user', text: message }] })
  return learn(words.join(' '))
}

export function createSuggestSocket() {
  const socket = {
    readyState: WebSocket.OPEN,
    close() {},
    async send(question) {
      const { list } = await suggest(`${JSON.parse(question).words.join(' ')} `, 8)
      socket.onmessage({ data: JSON.stringify({ suggestions: list }) })
    },
  }
  return socket
}

const nothing = () => {}
const control = { mode: 'off', enabled: false, register: nothing, unregister: nothing, setEyeHoldRepeatEnabled: nothing }
export const useInputControl = () => control
