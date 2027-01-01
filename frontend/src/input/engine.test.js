import test from 'node:test'
import assert from 'node:assert/strict'
import { createEngine } from './engine.js'

const settings = { steadyMs: 100, selectBy: 'RIGHT', holdMs: 1000, repeat: false, repeatMs: 500 }

// Plays "LEFT 300" as LEFT for 300 ms, one sample every 20 ms, and returns the commands with their times. NEW means that
// another screen has opened, and SILENT that the sensor says nothing.
function play(options, ...parts) {
  const engine = createEngine(() => ({ ...settings, ...options }))
  const commands = []
  let time = options.from ?? 0
  for (const part of parts) {
    const [direction, ms] = part.split(' ')
    if (direction === 'NEW') engine.forget()
    if (direction === 'SILENT') time += Number(ms)
    if (direction === 'SILENT') continue
    for (const end = time + Number(ms); time < end; time += 20) {
      const { command, begunAt } = engine(direction, time)
      if (command) commands.push(`${command} ${options.showBegin ? begunAt : time}`)
    }
  }
  return commands
}

test('a direction counts only after it was steady', () => {
  assert.deepEqual(play({}, 'CENTER 200', 'LEFT 80', 'CENTER 500'), [])
  assert.deepEqual(play({}, 'CENTER 200', 'LEFT 200', 'CENTER 200'), ['LEFT 300'])
  assert.deepEqual(play({ steadyMs: 0 }, 'CENTER 200', 'LEFT 20', 'CENTER 200'), ['LEFT 200'])
})

test('moves once per movement, or again and again with repeat', () => {
  assert.deepEqual(play({}, 'LEFT 2000', 'CENTER 200', 'LEFT 200'), ['LEFT 100', 'LEFT 2300'])
  assert.deepEqual(play({}, 'LEFT 300', 'UP 300'), ['LEFT 100', 'UP 400'])
  assert.deepEqual(play({ repeat: true }, 'LEFT 1200'), ['LEFT 100', 'LEFT 600', 'LEFT 1100'])
})

test('a short flicker does not interrupt', () => {
  assert.deepEqual(play({}, 'LEFT 400', 'CENTER 40', 'LEFT 400'), ['LEFT 100'])
  assert.deepEqual(play({}, 'RIGHT 600', 'DOWN 40', 'RIGHT 600'), ['SELECT 1100'])
})

test('the select direction selects once when held, and moves when released early', () => {
  assert.deepEqual(play({}, 'RIGHT 5000', 'CENTER 200', 'RIGHT 1200'), ['SELECT 1100', 'SELECT 6300'])
  assert.deepEqual(play({}, 'RIGHT 600', 'CENTER 200'), ['RIGHT 700'])
  assert.deepEqual(play({}, 'RIGHT 600', 'UP 200'), ['RIGHT 700', 'UP 720'])
  assert.deepEqual(play({ repeat: true }, 'RIGHT 5000'), ['SELECT 1100'])
})

test('resting in the middle selects once after a movement', () => {
  const middle = { selectBy: 'CENTER' }
  assert.deepEqual(play(middle, 'CENTER 5000'), [])
  assert.deepEqual(play(middle, 'LEFT 300', 'CENTER 5000'), ['LEFT 100', 'SELECT 1400'])
  assert.deepEqual(play(middle, 'RIGHT 300', 'CENTER 400', 'UP 300', 'CENTER 1200'), ['RIGHT 100', 'UP 800', 'SELECT 2100'])
})

test('a lost signal cancels everything and never causes a command', () => {
  assert.deepEqual(play({}, 'RIGHT 1000', 'NONE 3000'), [])
  assert.deepEqual(play({}, 'RIGHT 1000', 'NONE 20', 'RIGHT 1000'), [])
  assert.deepEqual(play({ selectBy: 'CENTER' }, 'LEFT 300', 'CENTER 500', 'NONE 20', 'CENTER 3000'), ['LEFT 100'])
  // still held after the signal came back: not a new movement, not a second selection
  assert.deepEqual(play({}, 'LEFT 300', 'NONE 100', 'LEFT 1000'), ['LEFT 100'])
  assert.deepEqual(play({}, 'RIGHT 1200', 'NONE 100', 'RIGHT 3000'), ['SELECT 1100'])
})

test('silence never selects', () => {
  const engine = createEngine(() => settings)
  engine('RIGHT', 0)
  engine('RIGHT', 500)
  assert.equal(engine('NONE', 9000).command, null)
})

test('after the browser stood still, old samples do not select', () => {
  const engine = createEngine(() => settings)
  for (let time = 0; time <= 300; time += 20) engine('RIGHT', time)
  // These waited for five seconds. The head is upright again long ago.
  for (const time of [5300, 5301, 5302]) assert.equal(engine('RIGHT', time).command, null)
  assert.equal(engine('CENTER', 5303).command, null)
})

test('reports the progress towards the selection', () => {
  const engine = createEngine(() => settings)
  let time = 0
  let progress
  const play = (direction, end) => {
    for (; time <= end; time += 20) ({ progress } = engine(direction, time))
    return progress
  }
  assert.equal(play('RIGHT', 100), 0)
  assert.equal(play('RIGHT', 600), 0.5)
  assert.equal(play('CENTER', 620), 0.5) // maybe only a flicker
  assert.equal(play('CENTER', 720), 0)
  assert.equal(play('RIGHT', 1820), 0.98)
  assert.equal(play('NONE', 1840), 0)
})

test('changing a setting while the direction is held is not a new movement', () => {
  let holdMs = 1000
  const engine = createEngine(() => ({ ...settings, holdMs, repeat: true }))
  const commands = []
  for (let time = 0; time < 5000; time += 20) {
    const { command } = engine('RIGHT', time)
    if (command) commands.push(`${command} ${time}`)
    if (command === 'SELECT') holdMs -= 200 // selected "Hold time: shorter"
  }
  assert.deepEqual(commands, ['SELECT 1100'])
})

test('a selection says when it was begun', () => {
  assert.deepEqual(play({ showBegin: true }, 'CENTER 200', 'RIGHT 600', 'DOWN 40', 'RIGHT 600'), ['SELECT 180'])
  assert.deepEqual(play({ showBegin: true, selectBy: 'CENTER' }, 'CENTER 200', 'LEFT 300', 'CENTER 1200'), ['LEFT 180', 'SELECT 180'])
  // Nobody knows what happened since the middle was seen last.
  assert.deepEqual(play({ showBegin: true }, 'CENTER 200', 'NONE 2000', 'RIGHT 1200'), ['SELECT 180'])
  assert.deepEqual(play({ showBegin: true }, 'CENTER 200', 'SILENT 1000', 'RIGHT 1200'), ['SELECT 180'])
  // A lost signal or a slow blink, which looks like "down", does not begin it anew. Only the middle does.
  assert.deepEqual(play({ showBegin: true }, 'CENTER 200', 'RIGHT 300', 'NONE 40', 'RIGHT 1200'), ['SELECT 180'])
  assert.equal(play({ showBegin: true }, 'CENTER 200', 'RIGHT 300', 'DOWN 300', 'RIGHT 1200').at(-1), 'SELECT 180')
  assert.deepEqual(play({ showBegin: true }, 'CENTER 200', 'DOWN 40', 'CENTER 200', 'RIGHT 1200'), ['SELECT 420'])
  assert.deepEqual(play({ showBegin: true }, 'CENTER 200', 'DOWN 200', 'CENTER 120', 'RIGHT 1200'), ['DOWN 180', 'SELECT 500'])
})

test('what was held when the input started was begun long ago', () => {
  assert.deepEqual(play({ showBegin: true, from: 5000 }, 'RIGHT 1200', 'CENTER 200', 'RIGHT 1200'), ['SELECT 0', 'SELECT 6380'])
})

test('what was held when another screen opened has to be released first', () => {
  assert.deepEqual(play({}, 'RIGHT 600', 'NEW', 'RIGHT 3000', 'CENTER 200', 'RIGHT 1200'), ['SELECT 4900'])
  assert.deepEqual(play({ selectBy: 'CENTER' }, 'LEFT 300', 'CENTER 500', 'NEW', 'CENTER 3000', 'LEFT 300', 'CENTER 1200'), ['LEFT 100', 'LEFT 3900', 'SELECT 5200'])
  assert.deepEqual(play({ selectBy: 'CENTER', repeat: true }, 'UP 300', 'NEW', 'UP 2000', 'CENTER 3000'), ['UP 100'])
  assert.deepEqual(play({}, 'CENTER 300', 'RIGHT 60', 'NEW', 'RIGHT 3000', 'CENTER 200', 'RIGHT 1200'), ['SELECT 4660'])
})
