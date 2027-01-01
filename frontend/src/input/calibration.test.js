import assert from 'node:assert/strict'
import test from 'node:test'
import { isMeantFor } from './input.js'
import { createBlink, createMiddle, directionOf, isCalibrated, isClear, measure, thresholds } from './calibration.js'

const seen = (point) => measure([...Array(10).fill({ left: 0, right: 0, ...point }), { x: 8, y: 8, left: 1, right: 1 }, { x: -8, y: -8, left: 1, right: 1 }])
const at = (x, y) => seen({ x, y })
const points = { CENTER: at(0.1, 0.2), LEFT: at(-0.3, 0), RIGHT: at(0.4, 0), UP: at(0, -0.04), DOWN: at(0, 0.3) }

test('a weak "up" counts after the calibration, despite pictures that went wrong', () => {
  const limits = thresholds(points)
  assert.deepEqual(limits, { LEFT: 0.15, RIGHT: 0.2, UP: 0.02, DOWN: 0.15 })
  assert.equal(directionOf({ x: 0.01, y: -0.03 }, limits), 'UP')
  assert.equal(directionOf({ x: 0.01, y: 0.03 }, limits), 'CENTER')
  assert.equal(isCalibrated(points), true)
  assert.equal(isClear('UP', { ...points, UP: at(0, 0) }), false)
  assert.equal(isClear('LEFT', { ...points, LEFT: points.RIGHT }), false)
  assert.equal(measure([]), null)
})

test('the middle follows somebody who has moved, but not somebody who selects', () => {
  const limits = thresholds(points)
  for (const every of [40, 100]) {
    const middle = createMiddle({ x: 0, y: 0 })
    const right = { x: 0.4, y: 0 }
    const hold = (from, to) => {
      let direction
      for (let time = from; time <= to; time += every) middle.follow(right, (direction = directionOf(middle.offset(right), limits)), time)
      return direction
    }
    assert.equal(hold(0, 4000), 'RIGHT') // the longest time to hold a direction in the settings
    assert.equal(middle.offset(right).x, 0.4)
    assert.equal(hold(4100, 20000), 'CENTER')
  }
})

test('a blink already under way when an alert appears cannot close it', () => {
  const blink = createBlink()
  const lids = { open: 0, shut: 1 }
  const open = { left: 0, right: 0 }
  blink(open, 0, lids)
  for (let time = 100; time <= 1300; time += 100) blink({ left: 1, right: 1 }, time, lids)
  const duration = blink(open, 1400, lids)
  assert.equal(isMeantFor(200, 1400 - duration), false)
})

test('only a slow blink with both eyes presses, once, when they open', () => {
  const lids = { open: 0, shut: 1 }
  const open = { left: 0, right: 0 }
  const shut = { left: 1, right: 1 }
  for (const duration of [100, 200, 300, 700, 1500, 1600]) {
    const blink = createBlink()
    blink(open, 0, lids)
    for (let time = 100; time <= duration; time += 100) assert.equal(blink(shut, time, lids), false)
    assert.equal(blink(open, duration + 100, lids), duration >= 300 && duration <= 1500 ? duration : false)
    assert.equal(blink(open, duration + 200, lids), false)
  }
  for (const between of [null, { left: 0, right: 1 }, 'no picture']) {
    const blink = createBlink()
    blink(open, 0, lids)
    blink(shut, 100, lids)
    if (between !== 'no picture') blink(between, 250, lids)
    blink(shut, 400, lids)
    assert.equal(blink(open, 500, lids), false)
  }
})

test('eyelids that never open or close completely can blink too, after a calibration', () => {
  const drooping = { left: 0.45, right: 0.3 }
  const shut = { left: 0.8, right: 0.65 }
  const lids = { open: seen(drooping).open, shut: seen(shut).shut }
  assert.deepEqual(lids, { open: 0.45, shut: 0.65 })
  assert.equal(isClear('BLINK', {}, lids), true)
  assert.equal(isClear('BLINK', {}, { open: 0.45, shut: 0.5 }), false)
  const blink = createBlink()
  blink(drooping, 0, lids)
  for (const time of [100, 200, 300, 400]) blink(shut, time, lids)
  assert.equal(blink(drooping, 500, lids), 400)
})

test('a blink is pending only while closed eyes can still become a valid blink', () => {
  const lids = { open: 0, shut: 1 }
  const open = { left: 0, right: 0 }
  const shut = { left: 1, right: 1 }
  const blink = createBlink()
  assert.equal(blink.isPending(), false)
  blink(shut, 0, lids)
  assert.equal(blink.isPending(), false, 'eyes were not open first')
  blink(open, 100, lids)
  assert.equal(blink.isPending(), false)
  blink(shut, 200, lids)
  assert.equal(blink.isPending(), true)
  for (let time = 300; time <= 1600; time += 100) {
    blink(shut, time, lids)
    assert.equal(blink.isPending(), true)
  }
  blink(shut, 1700, lids)
  assert.equal(blink.isPending(), false, 'past 1500 ms it can no longer become a valid blink')
  blink(open, 1800, lids)
  blink(shut, 1900, lids)
  assert.equal(blink.isPending(), true)
  blink({ left: 0, right: 1 }, 2000, lids)
  assert.equal(blink.isPending(), false, 'a wink forgets the blink')
  blink(open, 2100, lids)
  blink(shut, 2200, lids)
  assert.equal(blink.isPending(), true)
  blink(null, 2300, lids)
  assert.equal(blink.isPending(), false, 'a lost face forgets the blink')
})
