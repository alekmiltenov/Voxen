import test from 'node:test'
import assert from 'node:assert/strict'
import { setImmediate } from 'node:timers/promises'
import { createBlink } from '../input/calibration.js'
import { isMeantFor } from '../input/input.js'
import { createAlarm, requestSms } from './alarm.js'

const failed = { text: 'SMS was NOT sent', why: 'no credit' }
const sent = { isSent: true, text: 'SMS delivered' }

// An alarm that was just started. answers: what is known after each request.
function begin(t, answers = [sent], isSelecting = () => false) {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] })
  t.mock.method(performance, 'now', () => Date.now())
  let begunAt
  let requests = 0
  const alarm = createAlarm({ requestSms: async () => answers[requests++], isSelecting, isMeantFor: (shownAt) => isMeantFor(shownAt, begunAt ?? Date.now()) })
  alarm.start()
  const { id } = alarm.get()
  assert.ok(id)
  return {
    alarm,
    id,
    select: (time) => (begunAt = time),
    requests: () => requests,
    async pass(ms) {
      for (let passed = 0; passed < ms; passed += 100) {
        t.mock.timers.tick(100)
        await setImmediate() // for the answers
      }
    },
  }
}

test('Cancel works for five seconds, and then nothing is sent', async (t) => {
  for (const seconds of [1, 3, 5.9]) {
    const { alarm, id, requests, pass } = begin(t)
    assert.deepEqual(alarm.get(), { id, step: 'countdown', left: 5, isLoud: true })
    await pass(seconds * 1000)
    alarm.close()
    assert.equal(alarm.get(), null)
    await pass(20000)
    assert.equal(requests(), 0)
    t.mock.timers.reset()
  }
})

test('one press does one thing, also if the hand shakes', async (t) => {
  const { alarm, pass } = begin(t)
  await pass(900)
  alarm.close()
  assert.equal(alarm.get().step, 'countdown', 'the press that chose Emergency does not cancel it')
  await pass(1000)
  alarm.close()
  await pass(900)
  alarm.start()
  assert.equal(alarm.get(), null, 'the press that cancelled does not call again')
})

test('a selection that began right after a change does not count', async (t) => {
  const { alarm, pass, select } = begin(t)
  select(900)
  await pass(2000)
  alarm.close()
  assert.equal(alarm.get().step, 'countdown')
  select(1100)
  await pass(200)
  alarm.close()
  assert.equal(alarm.get(), null)
})

test('the SMS is requested once, and the result stays until somebody closes it', async (t) => {
  const { alarm, id, requests, pass } = begin(t)
  await pass(5900)
  assert.deepEqual([alarm.get().left, requests()], [1, 0])
  await pass(100)
  assert.deepEqual(alarm.get(), { id, step: 'done', isLoud: true, ...sent })
  await pass(3600000)
  assert.deepEqual([alarm.get().step, requests()], ['done', 1])
  alarm.close()
  assert.equal(alarm.get(), null)
})

test('nobody can leave before the answer, and a failure can be tried again', async (t) => {
  const { alarm, id, requests, pass } = begin(t, [failed, new Promise(() => {})])
  await pass(6000)
  assert.deepEqual(alarm.get(), { id, step: 'done', isLoud: true, ...failed })
  await pass(1000)
  alarm.tryAgain()
  await pass(5000)
  assert.deepEqual([alarm.get(), requests()], [{ id, step: 'sending', isLoud: true }, 2])
  alarm.close()
  alarm.tryAgain()
  assert.deepEqual([alarm.get().step, requests()], ['sending', 2])
})

test('the siren goes on until it is stopped, also through the next steps', async (t) => {
  const { alarm, id, pass } = begin(t, [failed, failed])
  await pass(8000)
  alarm.toggleSiren()
  assert.equal(alarm.get().isLoud, false)
  await pass(1000)
  alarm.tryAgain()
  await pass(1000)
  assert.deepEqual(alarm.get(), { id, step: 'done', isLoud: false, ...failed })
})

test('whoever began to select Cancel in time may finish', async (t) => {
  let isSelecting = false
  const { alarm, requests, pass } = begin(t, [sent], () => isSelecting)
  await pass(5500)
  isSelecting = true
  await pass(3000)
  assert.equal(requests(), 0)
  alarm.close()
  assert.equal(alarm.get(), null)
})

test('a blink begun before the countdown ends may finish Cancel, but resting eyes cannot hold it forever', async (t) => {
  const lids = { open: 0, shut: 1 }
  const open = { left: 0, right: 0 }
  const shut = { left: 1, right: 1 }
  const blink = createBlink()
  const { alarm, requests, pass, select } = begin(t, [sent], () => blink.isPending())
  blink(open, 5700, lids)
  await pass(5800)
  blink(shut, 5800, lids)
  for (let time = 5900; time <= 6300; time += 100) {
    await pass(100)
    blink(shut, time, lids)
  }
  assert.equal(requests(), 0)
  const duration = blink(open, 6400, lids)
  assert.equal(duration, 600)
  select(6400 - duration)
  alarm.close()
  assert.equal(alarm.get(), null)
  assert.equal(requests(), 0)
  t.mock.timers.reset()

  // Eyes closed longer than 1500 ms can no longer become a valid blink, so the SMS goes out.
  const rest = createBlink()
  const second = begin(t, [sent], () => rest.isPending())
  rest(open, 5700, lids)
  await second.pass(5800)
  for (let time = 5800; time <= 7500; time += 100) {
    rest(shut, time, lids)
    await second.pass(100)
  }
  assert.equal(second.requests(), 1)
})

test('a signal that never rests cannot keep the SMS from going out', async (t) => {
  const { requests, pass } = begin(t, [sent], () => true)
  await pass(11000)
  assert.equal(requests(), 1)
})

test('after the computer was asleep there are five seconds again', async (t) => {
  const { alarm, requests, pass } = begin(t)
  await pass(5500)
  t.mock.timers.tick(3600000)
  assert.deepEqual([alarm.get().left, requests()], [5, 0])
  await pass(4900)
  assert.equal(requests(), 0)
  await pass(100)
  assert.equal(requests(), 1)
})

test('after a reload nothing starts, and nothing false is said', async (t) => {
  let saved = null
  const value = { getItem: () => saved, setItem: (_, text) => (saved = text) }
  Object.defineProperty(globalThis, 'sessionStorage', { value, configurable: true })
  t.after(() => delete globalThis.sessionStorage)
  const reload = () => createAlarm({ isReload: true }).get()
  assert.equal(reload(), null)

  const { alarm, id, pass } = begin(t)
  assert.deepEqual([reload().step, reload().text, reload().isLoud], ['done', 'SMS was NOT sent', false])
  saved = JSON.stringify({ step: 'sending', isLoud: true })
  assert.deepEqual([reload().step, reload().text, reload().isLoud], ['done', 'Nobody knows whether the SMS went out', false])
  await pass(6000)
  assert.deepEqual(reload(), { id, step: 'done', isLoud: false, ...sent })
  await pass(1000)
  alarm.close()
  assert.equal(reload(), null)
})

test('a copied tab does not claim that no SMS went out, also not after a reload', (t) => {
  let saved
  const value = { getItem: () => saved, setItem: (_, text) => (saved = text) }
  Object.defineProperty(globalThis, 'sessionStorage', { value, configurable: true })
  t.after(() => delete globalThis.sessionStorage)
  for (const [state, text] of [
    [{ step: 'countdown' }, 'Nobody knows whether the SMS went out'],
    [{ step: 'sending' }, 'Nobody knows whether the SMS went out'],
    [{ step: 'done', ...failed }, 'Nobody knows whether the SMS went out'], // the first tab may have tried again
    [{ step: 'done', ...sent }, 'SMS delivered'],
  ]) {
    saved = JSON.stringify(state)
    for (const isReload of [false, true]) assert.equal(createAlarm({ isReload }).get().text, text, JSON.stringify(state))
  }
})

test('a restored alarm cannot be pressed within its first second', async (t) => {
  let saved = JSON.stringify({ step: 'countdown', isLoud: true })
  const value = { getItem: () => saved, setItem: (_, text) => (saved = text) }
  Object.defineProperty(globalThis, 'sessionStorage', { value, configurable: true })
  t.after(() => delete globalThis.sessionStorage)
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] })
  t.mock.method(performance, 'now', () => Date.now())
  let requests = 0
  const restored = createAlarm({
    requestSms: async () => (requests++, sent),
    isSelecting: () => false,
    isMeantFor: (shownAt) => isMeantFor(shownAt, Date.now()),
  })
  t.mock.timers.tick(900)
  restored.tryAgain()
  assert.equal(requests, 0)
  t.mock.timers.tick(200)
  restored.tryAgain()
  await setImmediate()
  assert.equal(requests, 1)
})

test('damaged saved alarm data becomes nothing', (t) => {
  let saved = null
  const value = { getItem: () => saved, setItem: (_, text) => (saved = text) }
  Object.defineProperty(globalThis, 'sessionStorage', { value, configurable: true })
  t.after(() => delete globalThis.sessionStorage)
  for (const item of [{}, 123, { step: 'unknown' }, { step: 'done' }, { step: 'done', text: 123 }, { step: 'done', text: 'ok', why: 123 }]) {
    saved = JSON.stringify(item)
    assert.equal(createAlarm({}).get(), null, saved)
  }
})

test('only a clear answer counts', async (t) => {
  const NOT_SENT = 'SMS was NOT sent'
  const NOBODY_KNOWS = 'Nobody knows whether the SMS went out'
  const server = { store: 'sqlite' }
  let health, answer, asked
  t.mock.method(globalThis, 'fetch', async (path) => {
    asked = path
    const [status, body] = path === 'api/health' ? [200, health] : answer
    if (!body) throw new TypeError('Failed to fetch')
    return Response.json(body, { status })
  })
  for (const [text, isSent, ...given] of [
    ['SMS delivered', true, server, [200, { message: 'SMS delivered' }]],
    [NOT_SENT, undefined, server, [502, { detail: 'no credit' }]],
    [NOT_SENT, undefined, server, [403, { detail: 'Access denied.' }]],
    [NOBODY_KNOWS, undefined, server, [504, { detail: 'Twilio did not answer.' }]],
    [NOBODY_KNOWS, undefined, server, [500, { detail: 'The server could not finish the request.' }]],
    [NOBODY_KNOWS, undefined, server, [200, {}]],
    [NOBODY_KNOWS, undefined, server, []], // the connection broke
  ]) {
    [health, answer] = given
    const known = await requestSms()
    assert.deepEqual([known.text, known.isSent, asked], [text, isSent, 'api/emergency'], JSON.stringify(answer))
  }
  for (health of [undefined, { demo: true }]) {
    assert.equal((await requestSms()).text, NOT_SENT)
    assert.equal(asked, 'api/health', 'and certainly not, because nobody was asked')
  }
})

test('an alarm goes on in a browser that refuses locks', async (t) => {
  const locks = { request: async () => { throw new DOMException('', 'SecurityError') } }
  const before = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
  Object.defineProperty(globalThis, 'navigator', { value: { locks }, configurable: true })
  t.after(() => Object.defineProperty(globalThis, 'navigator', before))
  const { alarm, requests, pass } = begin(t)
  await pass(8000)
  assert.equal(requests(), 1)
  assert.equal(alarm.get().text, 'SMS delivered')
})
