import test from 'node:test'
import assert from 'node:assert/strict'
import { createEngine } from './engine.js'

const settings = { steadyMs: 100, selectBy: 'RIGHT', holdMs: 1000, repeat: false, repeatMs: 500 }

// Plays "LEFT 300" as LEFT for 300 ms, one sample every 20 ms, and returns the commands with their times.
function play(options, ...parts) {
  const engine = createEngine(() => ({ ...settings, ...options }))
  const commands = []
  let time = 0
  for (const part of parts) {
    const [direction, ms] = part.split(' ')
    for (const end = time + Number(ms); time < end; time += 20) {
      const { command } = engine(direction, time)
      if (command) commands.push(`${command} ${time}`)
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

test('reports the progress towards the selection', () => {
  const engine = createEngine(() => settings)
  const progress = (direction, time) => engine(direction, time).progress
  assert.equal(progress('RIGHT', 0), 0)
  assert.equal(progress('RIGHT', 100), 0)
  assert.equal(progress('RIGHT', 600), 0.5)
  assert.equal(progress('CENTER', 620), 0.5) // maybe only a flicker
  assert.equal(progress('CENTER', 720), 0)
  progress('RIGHT', 1000)
  assert.equal(progress('RIGHT', 2090), 0.99)
  assert.equal(progress('NONE', 2095), 0)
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
