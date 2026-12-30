import assert from 'node:assert/strict'
import test from 'node:test'
import { describeStatus } from '../pages/settings/statusInfo.js'
import { cleanPhrases, DEFAULT_PHRASES, parsePhrases } from './phrases.js'
import { sortVoices } from './speak.js'

test('phrases survive damaged storage and import JSON or plain lines', () => {
  for (const bad of [undefined, null, 'text', 42, {}]) assert.deepEqual(cleanPhrases(bad), DEFAULT_PHRASES)
  assert.deepEqual(cleanPhrases([]), [])
  assert.deepEqual(cleanPhrases(['  Hello  ', '', 5, 'Water']), ['Hello', 'Water'])
  assert.deepEqual(parsePhrases('["One", "Two "]'), ['One', 'Two'])
  assert.deepEqual(parsePhrases('First line\n\n  Second line  \r\n'), ['First line', 'Second line'])
})

test('voices are sorted English first, offline first, without duplicates', () => {
  const sorted = sortVoices([
    { voiceURI: 'bg', name: 'Bulgarian', lang: 'bg-BG', localService: true },
    { voiceURI: 'en-net', name: 'Google US', lang: 'en-US', localService: false },
    { voiceURI: 'en-b', name: 'Zira', lang: 'en-US', localService: true },
    { voiceURI: 'en-a', name: 'David', lang: 'en-US', localService: true },
    { voiceURI: 'en-a', name: 'David', lang: 'en-US', localService: true },
  ])
  assert.deepEqual(sorted.map((v) => v.voiceURI), ['en-a', 'en-b', 'en-net', 'bg'])
})

test('status never claims more than /api/health reports', () => {
  const offline = Object.fromEntries(describeStatus(null).map((item) => [item.id, item]))
  assert.equal(offline.server.ok, false)
  assert.equal(offline.suggestions.state, 'Basic only')

  const mixed = Object.fromEntries(describeStatus({
    store: 'memory',
    suggestions: 'loading',
    gaze: 'off',
    camera: true,
    head: true,
    sms: false,
    chat: true,
  }).map((item) => [item.id, item]))

  assert.equal(mixed.server.ok, true)
  assert.equal(mixed.store.ok, false)
  assert.match(mixed.store.detail, /forgotten when Voxen closes/i)
  assert.equal(mixed.suggestions.state, 'Loading')
  assert.equal(mixed.camera.ok, false)
  assert.equal(mixed.camera.state, 'Model off')
  assert.equal(mixed.head.ok, true)
  assert.equal(mixed.sms.ok, false)
  assert.equal(mixed.chat.state, 'Configured')
})
