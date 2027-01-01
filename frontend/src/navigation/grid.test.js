import test from 'node:test'
import assert from 'node:assert/strict'
import { move, pick, scan, settle, TURNS, usable } from './grid.js'

const screen = (...rows) => rows.map((ids) => ids.split(' ').map((id) => ({ id })))
const keys = screen('back help', 'a b c d', 'e f g', 'space done')
// Items fill their row evenly, except for the wide space bar.
const span = (id) => {
  if (id === 'space') return [0, 700]
  if (id === 'done') return [700, 1000]
  const row = keys.find((items) => items.some((item) => item.id === id))
  const width = 1000 / row.length
  const col = row.findIndex((item) => item.id === id)
  return [col * width, (col + 1) * width]
}
const go = (id, ...directions) =>
  directions.reduce((focus, direction) => move(keys, focus, direction, span), settle(keys, { id })).id

test('left and right wrap around within the row', () => {
  assert.equal(go('a', 'RIGHT'), 'b')
  assert.equal(go('d', 'RIGHT'), 'a')
  assert.equal(go('a', 'LEFT'), 'd')
})

test('up and down go to the item that is nearest horizontally', () => {
  assert.equal(go('d', 'DOWN'), 'g')
  assert.equal(go('d', 'UP'), 'help')
  assert.equal(go('f', 'DOWN'), 'space') // right above the wide item, even if its middle is further away
  assert.equal(go('g', 'DOWN'), 'done')
  assert.equal(go('back', 'UP'), 'back')
  assert.equal(go('done', 'DOWN'), 'done')
})

test('between two equally near items it is always the left one', () => {
  const rows = screen('speak delete', 'water')
  for (const rounding of [-0.4, 0, 0.4]) {
    const places = { speak: [0, 90], delete: [110, 200], water: [rounding, 200 + rounding] }
    assert.equal(move(rows, settle(rows, { id: 'water' }), 'UP', (id) => places[id]).id, 'speak')
  }
})

test('every item can be reached with the arrow keys', () => {
  const seen = new Set(['a'])
  for (const id of seen) for (const way of ['LEFT', 'RIGHT', 'UP', 'DOWN']) seen.add(go(id, way))
  assert.equal(seen.size, keys.flat().length)
})

test('the focus stays on its item, or goes to the nearest place that exists', () => {
  const focus = settle(keys, { id: 'g' })
  assert.deepEqual([focus.row, focus.col], [2, 2])
  assert.equal(settle(screen('x g', 'a b'), focus).id, 'g')
  assert.equal(settle(screen('back help', 'a b', 'e f'), focus).id, 'f')
  assert.equal(settle(screen('back help'), focus).id, 'help')
  assert.equal(settle(keys, { id: 'nothing' }).id, 'back')
  assert.equal(settle([], focus).id, 'g') // a page that is still empty
})

test('disabled items are skipped', () => {
  const rows = usable([[{ id: 'speak', disabled: true }], [{ id: 'a' }, { id: 'b', disabled: true }, { id: 'c' }]])
  assert.deepEqual(rows, [[{ id: 'a' }, { id: 'c' }]])
})

// Plays a scan: numbers are steps of the light, "press" is the switch.
function play(rows, ...events) {
  let focus = settle(rows, { id: rows[0][0].id })
  const selected = []
  for (const event of events) {
    if (event !== 'press') for (let i = 0; i < event; i++) focus = scan(rows, focus)
    else {
      const row = pick(rows, focus)
      if (!row) selected.push(focus.id)
      focus = row ?? { ...focus, picked: true, turns: TURNS } // as useGridNav does it
    }
  }
  return { focus, selected }
}

test('one switch: rows first, then the items of the picked row', () => {
  assert.deepEqual(play(keys, 1, 'press', 2, 'press').selected, ['c'])
  assert.deepEqual(play(keys, 5, 'press', 'press').selected, ['a']) // the rows start again at the top
  assert.deepEqual(play(screen('a b', 'only'), 1, 'press').selected, ['only']) // one item: selected at once
})

test('one switch: after two turns without a press it returns to the rows', () => {
  assert.equal(play(keys, 1, 'press', 7).focus.id, 'd')
  assert.equal(play(keys, 1, 'press', 7).focus.picked, true)
  assert.equal(play(keys, 1, 'press', 8).focus.picked, false)
  assert.deepEqual(play(keys, 1, 'press', 9, 'press', 'press').selected, ['e'])
})

test('one switch: another press at once selects the same item again, otherwise it returns to the rows', () => {
  assert.deepEqual(play(keys, 1, 'press', 2, 'press', 'press').selected, ['c', 'c'])
  const { focus, selected } = play(keys, 1, 'press', 2, 'press', 1, 'press', 'press')
  assert.deepEqual(selected, ['c', 'a'])
  assert.equal(focus.row, 1)
})

test('one switch: every item can be reached', () => {
  const reached = keys.flatMap((row, r) => row.map((_, c) => play(keys, r, 'press', c, 'press').selected[0]))
  assert.deepEqual(reached, keys.flat().map((item) => item.id))
})
