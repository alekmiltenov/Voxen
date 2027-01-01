import test, { beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { setImmediate } from 'node:timers/promises'
import { chat, nothing, send, tryAgain } from './chat.js'

let asked, answers
beforeEach((t) => {
  chat.set(nothing)
  asked = []
  answers = []
  t.mock.timers.enable({ apis: ['setTimeout'] })
  t.mock.method(globalThis, 'fetch', (path, { body }) => {
    asked.push(JSON.parse(body).messages)
    return new Promise((resolve, reject) => answers.push({ resolve, reject }))
  })
})
const user = (text) => ({ role: 'user', text })
const assistant = (text) => ({ role: 'assistant', text })
const answer = (reply, suggestions = ['Yes', 'No']) => answers.shift().resolve(Response.json({ reply, suggestions }))
async function pass(t, ms) {
  await setImmediate()
  t.mock.timers.tick(ms)
  await setImmediate()
}

test('the whole conversation is sent, and the answer brings new replies', async (t) => {
  send('Hello')
  assert.deepEqual(chat.get(), { messages: [user('Hello')], isWaiting: true })
  answer('Hi! How are you?', ['Good', 'Tired'])
  await pass(t, 1000)
  assert.deepEqual(chat.get(), { messages: [user('Hello'), assistant('Hi! How are you?')], replies: ['Good', 'Tired'], isUnread: true })
  send('Good')
  assert.deepEqual(asked[1], [user('Hello'), assistant('Hi! How are you?'), user('Good')])
})

test('a quick answer waits until nobody can still be pressing the old reply', async (t) => {
  send('Hello')
  answer('Hi!')
  await pass(t, 900)
  assert.equal(chat.get().isWaiting, true)
  await pass(t, 100)
  assert.equal(chat.get().messages.length, 2)
})

test('an error keeps the message, and it can be sent again', async (t) => {
  send('Hello')
  answers.shift().resolve(Response.json({ detail: 'AI chat could not answer.' }, { status: 502 }))
  await pass(t, 1000)
  assert.deepEqual(chat.get(), { messages: [user('Hello')], error: 'AI chat could not answer.' })
  tryAgain()
  assert.deepEqual(asked, [[user('Hello')], [user('Hello')]])
  answers.shift().reject(new TypeError('Failed to fetch'))
  await pass(t, 1000)
  assert.deepEqual(chat.get(), { messages: [user('Hello')], error: 'The Voxen server does not answer.' })
})

test('an answer to an older message comes too late', async (t) => {
  send('Hello')
  send('Are you there?')
  answer('Hi!')
  await pass(t, 1000)
  assert.deepEqual(chat.get(), { messages: [user('Hello'), user('Are you there?')], isWaiting: true })
  answer('Yes, I am.')
  await pass(t, 1000)
  assert.deepEqual(chat.get().messages.at(-1), assistant('Yes, I am.'))
})

test('a reload loses nothing, and nobody waits for ever', async (t) => {
  const saved = { messages: [user('Hello')], isWaiting: true }
  const value = { getItem: () => JSON.stringify(saved) }
  Object.defineProperty(globalThis, 'sessionStorage', { value, configurable: true })
  t.after(() => delete globalThis.sessionStorage)
  const { chat } = await import('./chat.js?reloaded')
  assert.deepEqual(chat.get(), { messages: [user('Hello')], error: 'This page was reloaded before the answer came.' })
})

test('damaged saved chat data becomes nothing', async (t) => {
  let saved = null
  const value = { getItem: () => saved }
  Object.defineProperty(globalThis, 'sessionStorage', { value, configurable: true })
  t.after(() => delete globalThis.sessionStorage)
  const bad = [{}, 123, { messages: [null] }, { messages: [{ role: 'other', text: 'hi' }] }, { messages: [], replies: 123 }, { messages: [], error: 123 }]
  for (const [i, item] of bad.entries()) {
    saved = JSON.stringify(item)
    const { chat } = await import(`./chat.js?bad=${i}`)
    assert.deepEqual(chat.get(), nothing, saved)
  }
})
