import test from 'node:test'
import assert from 'node:assert/strict'
import { clean, defaults, goBack, keep, restore, settings, tryOut } from './settings.js'
import { createSavedStore } from './store.js'

test('damaged or old settings become usable ones', () => {
  for (const saved of [undefined, null, 7, 'text', [], {}, { head: null, mode: 5 }]) assert.deepEqual(clean(saved), defaults)
  const mixed = clean({ mode: 'head', scanMs: 99999, restMs: 'x', rate: null, unknown: 1, head: { holdMs: 1, selectBy: 'SIDEWAYS', repeat: true } })
  assert.equal(mixed.mode, 'head')
  assert.equal(mixed.scanMs, 5000)
  assert.equal(mixed.restMs, defaults.restMs)
  assert.equal(mixed.rate, 1)
  assert.equal('unknown' in mixed, false)
  assert.deepEqual(mixed.head, { ...defaults.head, holdMs: 400, repeat: true })
  assert.deepEqual(clean({ list: { 0: 'a' } }, { list: ['b'] }), { list: ['b'] })
})

test('a change that was never confirmed does not survive a reload', () => {
  const before = JSON.stringify({ mode: 'switch', scanMs: 2000 })
  const { mode, scanMs, before: rest } = restore({ mode: 'head', scanMs: 1200, before })
  assert.deepEqual([mode, scanMs, rest], ['switch', 2000, ''])
  assert.equal(restore({ mode: 'head' }).mode, 'head')
  assert.equal(restore({ mode: 'head', before: 'nonsense' }).mode, 'head')
})

test('a calibration stays when the change that is tried goes back', () => {
  tryOut({ mode: 'webcam' })
  tryOut({ mode: 'blink' }) // the first way back counts
  keep({ blink: { ...settings.get().blink, lids: { open: 0.3, shut: 0.6 } } })
  goBack()
  const { mode, blink, before } = settings.get()
  assert.deepEqual([mode, blink.lids, before], ['touch', { open: 0.3, shut: 0.6 }, ''])
})

test('a saved store works with a full, blocked or damaged storage', () => {
  const storages = [
    { getItem: () => '{damaged', setItem() {} },
    { getItem: () => null, setItem() { throw new Error('full') } },
  ]
  for (const storage of [...storages.map((s) => () => s), () => { throw new Error('blocked') }]) {
    const store = createSavedStore('key', (saved) => saved ?? 'default', storage)
    assert.equal(store.get(), 'default')
    store.set('changed')
    assert.equal(store.get(), 'changed')
  }
})
