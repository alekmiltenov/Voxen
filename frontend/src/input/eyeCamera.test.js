import assert from 'node:assert/strict'
import test from 'node:test'
import { health } from '../server.js'
import { eyeCamera } from './eyeCamera.js'
import { guide, quiet } from './webcam.js'

test('a blink preserves a hold and the camera works again on a guide problem', (t) => {
  let socket
  let now = 0
  t.mock.method(performance, 'now', () => now)
  globalThis.location = { href: 'http://localhost/' }
  globalThis.WebSocket = class {
    constructor() { socket = this }
    close() {}
  }
  health.set({})
  const seen = []
  const stop = eyeCamera.start((name) => seen.push(name))
  const send = (name) => socket.onmessage({ data: JSON.stringify({ name }) })
  send('LEFT')
  now = 200
  send('CLOSED')
  now = 510
  send('CLOSED')
  guide.set('eyeCamera')
  send('RIGHT')
  quiet(false)
  send('RIGHT')
  stop()
  assert.deepEqual(seen, ['LEFT', 'CLOSED', 'NONE', 'RIGHT'])
})
