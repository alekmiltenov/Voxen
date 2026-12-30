import assert from 'node:assert/strict'
import test from 'node:test'
import { createBlink, directionOf, follow, measure, thresholds, unclear } from './calibration.js'

test('weak up is distinct after calibration despite stray frames, blinks and a missing face', () => {
  const at = (x, y) => measure([...Array(10).fill({ x, y }), null, { x: 8, y: 8 }, { closed: true, x: -8, y: -8 }])
  const points = { CENTER: at(0, 0), LEFT: at(-0.3, 0), RIGHT: at(0.4, 0), UP: at(0, -0.04), DOWN: at(0, 0.3) }
  const limits = thresholds(points)
  assert.deepEqual(limits, { LEFT: 0.15, RIGHT: 0.2, UP: 0.02, DOWN: 0.15 })
  assert.equal(directionOf({ x: 0.01, y: -0.03 }, limits), 'UP')
  assert.equal(directionOf({ x: 0.01, y: 0.03 }, limits), 'CENTER')
  assert.deepEqual(unclear(points), [])
  assert.deepEqual(unclear({ ...points, UP: points.CENTER }), ['UP'])
  assert.equal(measure([null, null]), null)
})

test('drift follows rest slowly, independent of frame rate', () => {
  for (const ms of [40, 100]) {
    const center = { x: 0, y: 0 }
    for (let t = 0; t < 15000; t += ms) follow(center, { x: 1, y: -1 }, ms)
    assert.ok(Math.abs(center.x - 0.632) < 0.001)
    assert.equal(center.y, -center.x)
  }
})

test('only a measured deliberate blink presses once, on release', () => {
  const open = { left: 0, right: 0 }
  const shut = { left: 1, right: 1 }
  for (const duration of [100, 200, 300, 700, 1500, 1600]) {
    const blink = createBlink()
    blink(open, 0)
    for (let t = 100; t <= duration; t += 100) assert.equal(blink(shut, t), false)
    assert.equal(blink(open, duration + 100), duration >= 300 && duration <= 1500)
    assert.equal(blink(open, duration + 200), false)
  }
  for (const interruption of [null, { left: 0, right: 1 }, 'gap']) {
    const blink = createBlink()
    blink(open, 0)
    blink(shut, 100)
    if (interruption !== 'gap') blink(interruption, 250)
    blink(shut, 400)
    assert.equal(blink(open, 500), false)
  }
})
