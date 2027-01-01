// Can somebody who has only arrow keys, or only one switch, use every button on every screen? Can they read it from
// a bed? Needs Chrome and the built app: npm run build && npm run check
/* global buttons, nameOf */

import assert from 'node:assert/strict'
import { Buffer } from 'node:buffer'
import { after, describe, test } from 'node:test'
import axe from 'axe-core'
import { chromium } from 'playwright-core'
import { preview } from 'vite'

const screens = [
  '', 'speak', 'keyboard', 'phrases', 'food-and-drink', 'pain', 'pain/left-arm', 'ai-chat', 'ai-chat/write', 'emergency',
  'settings/control', 'settings/calibration', 'settings/phrases', 'settings/voice', 'settings/status',
]
// These have no address. What they say: the screen they cover, what was chosen there, and how long ago.
const dialogs = {
  'SMS in 5 s': ['', 'Emergency', 500],
  'SMS was NOT sent': ['', 'Emergency', 7000],
  'No, go back': ['settings/control', 'Input: One switch button, key or tap', 100, { mode: 'touch' }],
}
const sizes = { laptop: [1366, 768], small: [1024, 600], tablet: [800, 1280], phone: [390, 844] }
const SCAN_MS = 1200

const server = await preview({ preview: { host: '127.0.0.1', port: 0 } })
const chrome = await chromium.launch({ channel: 'chrome' })
after(() => Promise.all([chrome.close(), server.close()]))

async function open(name, settings = {}, [width, height] = sizes.laptop) {
  const [screen, chosen, ms, before] = dialogs[name] ?? [name]
  const context = await chrome.newContext({ viewport: { width, height }, hasTouch: true })
  // Never reaches a server that happens to run: nobody may get an SMS from a test.
  await context.route(/\/api\//, (route) => route.abort())
  await context.routeWebSocket(/\/ws\//, () => {})
  await context.addInitScript((saved) => {
    localStorage.voxen ??= JSON.stringify(saved)
    window.said = []
    speechSynthesis.getVoices = () => [{ name: 'Test', lang: 'en-US', localService: true }]
    speechSynthesis.speak = ({ text }) => text && window.said.push(text)
    window.SpeechSynthesisUtterance = function (text) { this.text = text }
    window.AudioContext = class extends AudioContext { constructor() { super(); window.siren = this } }
    window.nameOf = (button) => (button.ariaLabel ?? button.innerText).replace(/\s+/g, ' ').trim()
    // The header of the home screen only repeats the Settings tile, for a helper with a mouse.
    window.buttons = () => [...document.querySelectorAll('button:enabled')]
      .filter((button) => button.checkVisibility() && !button.closest(location.hash === '#/' ? '.header, [inert]' : '[inert]'))
    window.lit = () => buttons().flatMap((button, i) => (button.dataset.here ? i : []))
  }, { ...settings, ...before })
  await context.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = async () => { throw new DOMException('', 'NotAllowedError') }
    window.ownPerformance = performance
    window.awake = 0
    navigator.wakeLock.request = async () => void window.awake++
  })
  const page = await context.newPage()
  page.errors = []
  page.on('pageerror', (error) => page.errors.push(error.message))
  await page.clock.install()
  await page.addInitScript(() => { // the clock's own knows nothing about reloads
    performance.getEntriesByType = (type) => window.ownPerformance.getEntriesByType(type)
  })
  await page.goto(server.resolvedUrls.local[0] + '#/' + screen)
  await page.waitForSelector('[data-here]')
  // From now on time passes only when a test says so. Otherwise the result would depend on how busy the computer is.
  await page.clock.pauseAt(await page.evaluate(() => Date.now() + 10000)) // more than it can take to get there
  if (chosen) {
    await page.evaluate((chosen) => buttons().find((button) => nameOf(button) === chosen).click(), chosen)
    await page.clock.runFor(ms)
    await page.getByText(name).waitFor()
  }
  return page
}

const lit = (page) => page.evaluate(() => window.lit())
const missed = (page, reached) =>
  page.evaluate((reached) => buttons().filter((_, i) => !reached.includes(i)).map(nameOf), [...reached])

// Somebody who tilts the head. The returned function holds a direction for some milliseconds.
async function wearHeadset(page) {
  const address = page.url()
  await page.goto('about:blank') // nothing that was asked before gets an answer now
  let socket // the newest one
  let connect
  const connected = new Promise((resolve) => (connect = resolve))
  await page.context().routeWebSocket(/ws\/head/, (opened) => connect((socket = opened)))
  await page.context().route(/\/api\/health/, (route) => route.fulfill({ json: {} }))
  await page.goto(address)
  await connected
  return async (command, ms) => {
    for (let passed = 0; passed < ms; passed += 50) {
      socket.send(JSON.stringify({ command }))
      await page.clock.runFor(50)
    }
  }
}

// Contrast, names, roles and more, as far as a program can judge.
async function assertAccessible(page) {
  await page.clock.resume() // axe-core waits now and then
  await page.evaluate(axe.source)
  const found = await page.evaluate(async () => {
    const { violations } = await window.axe.run({ runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] })
    return violations.flatMap(({ help, nodes }) => nodes.map(({ html }) => `${help}: ${html}`))
  })
  assert.deepEqual(found, [])
}

// A finger that stays on this place for some milliseconds, while something else happens.
async function touch(page, x, y, ms, meanwhile) {
  const finger = await page.context().newCDPSession(page)
  await finger.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] })
  await meanwhile?.()
  await page.clock.runFor(ms)
  await finger.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
}

// Until the dialog with this text has the input, which is a moment after it can be seen.
const dialog = (page, hasText) => page.locator('.large-text', { hasText, has: page.locator(':focus') }).waitFor()

async function assertAll(page, reached) {
  assert.deepEqual(await missed(page, reached), [], 'not reached')
  assert.deepEqual(page.errors, [])
}

// With one switch: waits until the button lights up and presses, first for its row, then for the button itself.
async function choose(page, name, press = () => page.keyboard.press('Space')) {
  for (const alone of [false, true]) {
    for (let step = 0; ; step++) {
      assert.ok(step < 20, `${name} never lights up`)
      const names = await page.evaluate(() => window.lit().map((i) => nameOf(buttons()[i])))
      if (names.includes(name) && (!alone || names.length === 1)) break
      await page.clock.runFor(SCAN_MS)
    }
    await press()
    await page.clock.runFor(300) // a second press before that comes from a shaking hand
  }
  await page.clock.runFor(500) // for the next words
}

for (const screen of [...screens, ...Object.keys(dialogs)]) {
  describe(`/${screen}`, { concurrency: true }, () => {
    test('the arrow keys reach every button', async () => {
      const page = await open(screen)
      const reached = new Set(await lit(page))
      for (const from of reached) {
        for (const key of ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown']) {
          await page.evaluate((from) => buttons()[from].focus(), from)
          await page.keyboard.press(key)
          for (const next of await lit(page)) reached.add(next)
        }
      }
      await assertAll(page, reached)
    })

    test('one switch reaches every button', async () => {
      const page = await open(screen, { mode: 'switch', scanMs: SCAN_MS })
      const reached = new Set()
      for (let step = 0; step < 40 && (await missed(page, reached)).length; step++) {
        for (const button of await lit(page)) reached.add(button)
        await page.clock.runFor(SCAN_MS)
      }
      await assertAll(page, reached)
    })

    test('axe-core finds nothing against WCAG 2.2 AA', async () => assertAccessible(await open(screen)))

    for (const [name, size] of Object.entries(sizes)) {
      test(`nothing is cut off, hidden or too small on a ${name}`, async () => {
        const page = await open(screen, {}, size)
        assert.deepEqual(await page.evaluate(() => {
          const found = []
          const places = [...document.querySelectorAll('button')].filter((button) => button.checkVisibility() && !button.closest('[inert]')).map((button) => ({ name: nameOf(button), button, box: button.getBoundingClientRect() }))
          for (const { name, button, box } of places) {
            if (box.height < 72 || box.width < 72) found.push(`${name} is small: ${Math.round(box.width)}x${Math.round(box.height)}`)
            if (box.left < 0 || box.right > innerWidth) found.push(`${name} is outside`)
            const text = document.createRange()
            text.selectNodeContents(button.querySelector('.tile-text') ?? button)
            const inner = text.getBoundingClientRect()
            if (inner.left < box.left || inner.right > box.right || inner.top < box.top || inner.bottom > box.bottom) found.push(`${name} is cut off`)
          }
          for (const [i, a] of places.entries()) for (const b of places.slice(i + 1)) {
            if (a.box.right > b.box.left + 1 && b.box.right > a.box.left + 1 && a.box.bottom > b.box.top + 1 && b.box.bottom > a.box.top + 1) found.push(`${a.name} covers ${b.name}`)
          }
          return found
        }), [])
      })
    }
  })
}

test('a resting pointer does not select because the computer or the tab stood still', async () => {
  const page = await open('', { rest: true, restMs: 1500 })
  const screen = () => page.evaluate(() => location.hash)
  await page.mouse.move(5, 5)
  await page.getByRole('button', { name: 'Speak' }).hover()
  await page.clock.runFor(100)
  await page.clock.fastForward(60000)
  assert.equal(await screen(), '#/')
  await page.clock.runFor(1500)
  assert.equal(await screen(), '#/speak')
})

describe('the alarm', { concurrency: true }, () => {
  const news = (page) => page.locator('.alarm-news').innerText()
  const siren = (page) => page.evaluate(() => window.siren?.state)
  const tile = (page, name) => page.getByRole('button', { name, exact: true })

  // The server is there, and the test decides what it answers. Returns the requests for an SMS.
  async function withServer(page, answer) {
    const requests = []
    await page.context().route(/\/api\/(health|emergency)/, (route) => {
      if (route.request().url().endsWith('/health')) return route.fulfill({ json: {} })
      requests.push(route)
      return answer(route)
    })
    return requests
  }

  test('it calls out loud, asks for one SMS, and stays until somebody closes it', async () => {
    const page = await open('speak')
    const requests = await withServer(page, (route) => route.fulfill({ json: { message: 'SMS delivered' } }))
    await page.locator('.header [data-tone=danger]').click()
    await page.clock.runFor(3000)
    assert.deepEqual([await siren(page), await page.evaluate(() => window.said), requests.length], ['running', ['Help! I need help!'], 0])
    await page.clock.runFor(4000)
    await page.getByText('SMS delivered').waitFor()
    await page.clock.runFor(60000)
    assert.equal(requests.length, 1)
    assert.ok((await page.evaluate(() => window.said)).length > 8)

    await tile(page, 'Close').click()
    await page.getByRole('heading', { name: 'Speak' }).waitFor()
    const said = await page.evaluate(() => window.said.length)
    await page.clock.runFor(60000)
    assert.deepEqual([await siren(page), await page.evaluate(() => window.said.length), requests.length], ['closed', said, 1])
    assert.deepEqual(page.errors, [])
  })

  const ways = {
    'a key that is held on': async (page, emergency) => {
      await emergency.focus()
      for (let i = 0; i < 9; i++) await page.keyboard.down('Enter')
    },
    'a double click': (page, emergency) => emergency.dblclick(),
    'a pointer that rests and drifts': async (page, emergency) => {
      const { x, y, width } = await emergency.boundingBox()
      await page.mouse.move(5, 5)
      await page.mouse.move(x + width - 5, y + 40)
      await page.clock.runFor(1600)
      await page.mouse.move(x + width + 10, y + 40)
    },
  }
  for (const [way, choose] of Object.entries(ways)) {
    test(`${way} starts it and does not cancel it`, async () => {
      const page = await open('', { rest: true })
      const requests = await withServer(page, (route) => route.abort())
      await choose(page, tile(page, 'Emergency'))
      await page.clock.runFor(3000)
      assert.match(await news(page), /SMS in/)

      await tile(page, 'Cancel').click()
      await tile(page, 'Emergency').waitFor()
      await page.clock.runFor(60000)
      assert.deepEqual([await siren(page), requests.length], ['closed', 0])
    })
  }

  test('lifting one finger does not forget another on Cancel', async () => {
    const page = await open('SMS in 5 s')
    await page.clock.runFor(5400)
    const cancel = tile(page, 'Cancel')
    await cancel.evaluate((button) => {
      button.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 3, isPrimary: true }))
      button.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 2 }))
      button.dispatchEvent(new PointerEvent('pointerup', { pointerId: 3, isPrimary: true }))
    })
    await page.clock.runFor(200)
    assert.equal(await cancel.count(), 1)
    await cancel.evaluate((button) => button.dispatchEvent(new PointerEvent('pointercancel', { pointerId: 2 })))
    await page.clock.runFor(100)
    assert.equal(await cancel.count(), 0)
  })

  test('a finger on Cancel can finish after the countdown', async () => {
    const page = await open('SMS in 5 s')
    await page.clock.runFor(5400)
    const { x, y } = await tile(page, 'Cancel').boundingBox()
    await touch(page, x + 20, y + 20, 300)
    await tile(page, 'Emergency').waitFor({ timeout: 2000 })
  })

  test('without a server it says that no SMS went out, and stays loud', async () => {
    const page = await open('SMS was NOT sent')
    assert.match(await news(page), /The Voxen server does not answer[^]*Call for help out loud, the siren keeps going/)
    assert.equal(await siren(page), 'running')
  })

  test('if the answer gets lost it says that nobody knows', async () => {
    const page = await open('')
    await withServer(page, (route) => route.abort())
    await tile(page, 'Emergency').click()
    await page.clock.runFor(7000)
    await page.getByText('Nobody knows whether the SMS went out').waitFor()
  })

  test('a reload starts nothing, and says only what is known', async () => {
    const page = await open('SMS in 5 s')
    const requests = await withServer(page, () => {}) // never answers
    await page.reload()
    await page.getByText('SMS was NOT sent').waitFor()
    await page.clock.runFor(60000)
    assert.deepEqual([await siren(page), requests.length], [undefined, 0])

    const asked = page.waitForRequest(/emergency/)
    await tile(page, 'Try again').click()
    await page.getByText('Sending the SMS').waitFor()
    await asked
    await page.reload()
    await page.getByText('Nobody knows whether the SMS went out').waitFor()
    assert.equal(requests.length, 1)
  })

  test('a copied tab shows nothing while the first is open, and restores after it closes', async () => {
    async function duplicate(context, saved) {
      const copy = await context.newPage()
      copy.errors = []
      copy.on('pageerror', (error) => copy.errors.push(error.message))
      await copy.addInitScript((text) => sessionStorage.setItem('voxen-alarm', text), saved)
      await copy.clock.install()
      await copy.goto(server.resolvedUrls.local[0] + '#/')
      await copy.locator('[data-here] >> visible=true').first().waitFor()
      await copy.clock.pauseAt(await copy.evaluate(() => Date.now()))
      return copy
    }

    const page = await open('')
    const requests = await withServer(page, (route) => route.fulfill({ json: { message: 'SMS delivered' } }))
    await tile(page, 'Emergency').click()
    await page.clock.runFor(500)
    const saved = await page.evaluate(() => sessionStorage.getItem('voxen-alarm'))

    // While the first tab is still open, the copy cannot press Try again and clears its alarm.
    const copy = await duplicate(page.context(), saved)
    if (await tile(copy, 'Try again').count()) await tile(copy, 'Try again').click()
    await copy.clock.runFor(1000)
    assert.equal(await copy.locator('.alarm').count(), 0)
    await page.clock.runFor(7000)
    await page.getByText('SMS delivered').waitFor()
    assert.equal(requests.length, 1)
    assert.deepEqual(copy.errors, [])

    // The first tab may have sent the SMS after it was copied, so after it closes the copy does not say "NOT sent".
    const second = await open('SMS in 5 s')
    const savedSecond = await second.evaluate(() => sessionStorage.getItem('voxen-alarm'))
    const context = second.context()
    await second.close()
    const restored = await duplicate(context, savedSecond)
    await restored.evaluate(async () => { while ((await navigator.locks.query()).pending.length); }) // closing takes real time
    await restored.clock.runFor(2000)
    await restored.getByText('Nobody knows whether the SMS went out').waitFor()
    assert.deepEqual(restored.errors, [])
  })

  test('the address alone only asks', async () => {
    const page = await open('emergency')
    await page.clock.runFor(60000)
    assert.equal(await siren(page), undefined)
    await tile(page, 'Yes, call for help').click()
    await page.getByText('SMS in').waitFor()
  })

  test('it says why it is silent, and covers nothing with that', async () => {
    const page = await open('')
    await page.evaluate(() => {
      speechSynthesis.getVoices = () => []
      const Loud = AudioContext // before the first click or key it starts like this
      window.AudioContext = class extends Loud { constructor() { super(); this.suspend() } }
    })
    await tile(page, 'Emergency').click()
    await page.clock.runFor(7000)
    await page.getByText('SMS was NOT sent').waitFor()
    await page.getByText('The browser stays silent until the first click or key').waitFor()
    assert.doesNotMatch(await news(page), /the siren keeps going/)
    await page.mouse.click(5, 5)
    await page.waitForFunction(() => window.siren.state === 'running')
    await page.clock.runFor(8000)
    await page.getByText('This browser has no voice').waitFor()
    assert.match(await news(page), /Call for help out loud, the siren keeps going/)
    assert.match(await news(page), /SMS was NOT sent/)
    assert.equal(await page.locator('.large-text').count(), 1)
  })

  test('without a siren it does not claim the siren keeps going', async () => {
    const page = await open('')
    await page.evaluate(() => {
      window.AudioContext = class { constructor() { throw new Error('blocked') } }
    })
    await tile(page, 'Emergency').click()
    await page.clock.runFor(7000)
    await page.getByText('This browser has no siren').waitFor()
    assert.doesNotMatch(await news(page), /the siren keeps going/)
  })
})

test('what appears by itself is closed only by a direction that was begun after its first second', async () => {
  const page = await open('speak', { mode: 'head' })
  const hold = await wearHeadset(page)
  await page.evaluate(() => (speechSynthesis.getVoices = () => []))
  for (const name of ['I need', 'Speak']) await page.getByRole('button', { name, exact: true }).click()
  const large = page.locator('.large-text')
  await hold('CENTER', 1500)
  await hold('RIGHT', 3000) // half a second later the sentence is shown, because no voice has come
  assert.match(await large.innerText({ timeout: 2000 }), /no voice[^]*I need/)
  await hold('CENTER', 300)
  await hold('RIGHT', 1500)
  assert.equal(await large.count(), 0)

  await page.getByRole('button', { name: 'Speak', exact: true }).click()
  await hold('CENTER', 2900)
  await hold('RIGHT', 2500)
  assert.match(await large.innerText({ timeout: 2000 }), /no voice[^]*I need/)
})

test('a resting pointer selects nothing behind the alarm', async () => {
  const page = await open('speak', { rest: true })
  await page.mouse.move(5, 5)
  await page.getByRole('button', { name: 'Back', exact: true }).hover()
  await page.clock.runFor(500)
  await page.evaluate(() => buttons().find((button) => nameOf(button) === 'Help').click())
  await page.clock.runFor(3000)
  await dialog(page, 'SMS in')
  await page.keyboard.press('Escape')
  await page.getByRole('heading', { name: 'Speak' }).waitFor({ timeout: 2000 })
})

test('a resting pointer selects nothing behind what appears by itself', async () => {
  const page = await open('speak', { rest: true })
  await page.evaluate(() => (speechSynthesis.getVoices = () => []))
  for (const name of ['I need', 'Speak']) await page.getByRole('button', { name, exact: true }).click()
  await page.clock.runFor(1500)
  await page.getByRole('button', { name: 'Back', exact: true }).hover()
  await page.clock.runFor(1000) // half a second later the sentence is shown, because no voice has come
  await page.locator('.large-text').waitFor({ timeout: 2000 })
  await page.clock.runFor(3000)
  assert.equal(await page.evaluate(() => location.hash), '#/speak')
})

test('what appears by itself is not closed by a key, a tap or a resting pointer that came a little late', async () => {
  const page = await open('speak', { rest: true })
  await page.evaluate(() => (speechSynthesis.getVoices = () => []))
  for (const name of ['I need', 'Speak']) await page.getByRole('button', { name, exact: true }).click()
  await page.clock.runFor(2000)
  const close = page.getByRole('button', { name: 'Close' })
  const { x, y } = await close.boundingBox()
  await page.keyboard.press('Enter')
  await close.tap()
  await page.keyboard.down('Escape')
  await page.mouse.move(5, 5)
  await page.mouse.move(x + 20, y + 20)
  await page.clock.runFor(900)
  await touch(page, x + 20, y + 20, 500, () => page.keyboard.press('Enter'))
  await page.clock.runFor(3000)
  await page.keyboard.down('Escape') // still the same press
  assert.equal(await close.count(), 1)
  await page.keyboard.press('Enter')
  await close.waitFor({ state: 'detached', timeout: 2000 })
})

test('a pointer that comes over the round corner of a tile selects it', async () => {
  const page = await open('', { rest: true })
  const { x, y } = await page.getByRole('button', { name: 'Phrases' }).boundingBox()
  await page.mouse.move(5, 5)
  await page.mouse.move(x + 2, y + 2)
  await page.mouse.move(x + 40, y + 40)
  await page.clock.runFor(3000)
  assert.equal(await page.evaluate(() => location.hash), '#/phrases')
})

test('scrolling ends the rest of a pointer, because the tile moves away', async () => {
  const page = await open('settings/control', { rest: true }, sizes.small)
  await page.mouse.move(5, 5)
  await page.getByRole('button', { name: 'Input: One switch button, key or tap' }).hover()
  await page.clock.runFor(300)
  await page.mouse.wheel(0, 150)
  await page.waitForFunction(() => scrollY > 0)
  await page.clock.runFor(3000)
  assert.equal(await page.getByRole('button', { name: 'No, go back' }).count(), 0)
})

describe('what was there before a sentence that nobody could hear does not close it', () => {
  // The browser refuses to say it when the test calls page.refuse().
  async function openWithSentence(screen, settings, prepare = () => {}) {
    const page = await open('speak', { rest: true, ...settings })
    await prepare(page)
    await page.evaluate(() => (speechSynthesis.speak = (words) => (window.refuse = () => words.onerror({ error: 'not-allowed' }))))
    for (const name of ['I need', 'Speak']) await page.getByRole('button', { name, exact: true }).click()
    page.refuse = async () => {
      await page.evaluate(() => window.refuse())
      await dialog(page, 'I need')
    }
    await page.evaluate((screen) => (location.hash = `#/${screen}`), screen)
    return page
  }

  test('a finger, also if the question goes away meanwhile', async () => {
    const page = await openWithSentence('settings/control', { mode: 'head' })
    await page.getByRole('button', { name: 'Input: Touch' }).click()
    await page.clock.runFor(29000)
    await page.refuse()
    const close = page.getByRole('button', { name: 'Close' })
    const { x, y } = await close.boundingBox()
    await touch(page, x + 20, y + 20, 2000, () => {})
    assert.equal(await page.getByRole('button', { name: 'No, go back' }).count(), 0)
    assert.equal(await close.count(), 1)
  })

  test('a pointer that only trembles', async () => {
    const page = await openWithSentence('')
    await page.mouse.move(5, 5)
    await page.mouse.move(500, 690) // where "Close" comes up
    await page.refuse()
    const box = await page.getByRole('button', { name: 'Close' }).boundingBox()
    assert.ok(box.x < 500 && box.x + box.width > 510 && box.y < 690 && box.y + box.height > 690)
    await page.clock.runFor(2000)
    for (const x of [501, 502, 501]) {
      await page.mouse.move(x, 690)
      await page.clock.runFor(2000)
      await page.touchscreen.tap(700, 100) // a helper who touches the text
    }
    assert.equal(await page.locator('.large-text').count(), 1)
  })

  test('closing it with a double tap keeps nothing that was being tried', async () => {
    const page = await openWithSentence('settings/control', { mode: 'head' })
    await page.getByRole('button', { name: 'Input: Touch' }).click()
    await page.mouse.move(6, 6)
    await page.mouse.move(5, 5)
    await page.getByRole('button', { name: 'Yes, keep it' }).waitFor({ timeout: 2000 })
    await page.refuse()
    await page.clock.runFor(1100)
    const { x, y } = await page.getByRole('button', { name: 'Close' }).boundingBox()
    await page.touchscreen.tap(x + 60, y + 40)
    await page.touchscreen.tap(x + 60, y + 40)
    await page.locator('.large-text', { hasText: 'I need' }).waitFor({ state: 'detached', timeout: 2000 })
    const { mode, before } = await page.evaluate(() => JSON.parse(localStorage.voxen))
    assert.ok(mode === 'head' || before)
  })

  test('a tilt, also if the head is back in use only now', async () => {
    const page = await openWithSentence('settings/control', { mode: 'head' }, async (page) => (page.hold = await wearHeadset(page)))
    await page.getByRole('button', { name: 'Input: Touch' }).click()
    await page.clock.runFor(28000)
    await page.refuse()
    await page.hold('RIGHT', 6000)
    assert.equal(await page.getByRole('button', { name: 'No, go back' }).count(), 0)
    assert.equal(await page.locator('.large-text').count(), 1)
    await page.hold('CENTER', 300)
    await page.hold('RIGHT', 1500)
    assert.equal(await page.locator('.large-text').count(), 0)
  })

  test('a tilt that began while the headset was lost', async () => {
    const page = await openWithSentence('', { mode: 'head' }, async (page) => (page.hold = await wearHeadset(page)))
    await page.hold('CENTER', 300)
    await page.refuse()
    await page.hold('CENTER', 100)
    await page.clock.runFor(1000) // then the server says that the sensor is lost
    await page.hold('NONE', 50)
    await page.clock.runFor(1000)
    await page.hold('RIGHT', 3000)
    assert.equal(await page.locator('.large-text').count(), 1)
  })

  test('a pointer that rests in a question', async () => {
    const page = await openWithSentence('settings/control', { mode: 'head' })
    await page.getByRole('button', { name: 'Input: Touch' }).click()
    await page.mouse.move(6, 6)
    await page.mouse.move(5, 5)
    await page.getByRole('button', { name: 'Yes, keep it' }).hover()
    await page.clock.runFor(500)
    await page.refuse()
    await page.clock.runFor(3000)
    await page.keyboard.press('Escape')
    await page.locator('.large-text', { hasText: 'I need' }).waitFor({ state: 'detached', timeout: 2000 })
    assert.equal(await page.getByRole('button', { name: 'No, go back' }).count(), 1)
  })
})

test('the screen stays on, also after the page was hidden', async () => {
  const page = await open('')
  assert.equal(await page.evaluate(() => window.awake), 1)
  const show = (hidden) => page.evaluate((hidden) => {
    Object.defineProperty(document, 'hidden', { value: hidden, configurable: true })
    document.dispatchEvent(new Event('visibilitychange'))
    return window.awake
  }, hidden)
  assert.deepEqual([await show(true), await show(false)], [1, 2])
  await page.close()
})

test('a sentence that the browser refuses to say is shown large', async () => {
  const page = await open('speak', {}, sizes.phone)
  // Chrome does so inside speak() until the first click or key, which somebody who looks or tilts never makes.
  await page.evaluate(() => (speechSynthesis.speak = (utterance) => utterance.onerror?.({ error: 'not-allowed' })))
  for (const name of ['I need', 'help', 'Speak']) await page.getByRole('button', { name, exact: true }).click()
  assert.match(await page.locator('.large-text').innerText({ timeout: 2000 }), /until the first click or key[^]*I need help/)
  await assertAccessible(page)
})

test('a value that the server uses but could not save is shown, with the reason', async () => {
  const page = await open('settings/control', { mode: 'head' })
  let tilt = { alpha: 0.5, threshold: 0.35, deadzone: 0.2 }
  await page.context().route(/\/api\/(health|head)/, (route) => {
    const isSaving = route.request().method() === 'POST'
    if (isSaving) tilt = route.request().postDataJSON()
    return route.fulfill({ status: isSaving ? 500 : 200, json: isSaving ? { detail: 'This works now, but could not be saved.' } : tilt })
  })
  await page.reload() // finds the server
  const card = page.locator('.card', { hasText: 'Tilt needed' })
  assert.match(await card.innerText(), /20°/)
  await card.getByRole('button').last().click()
  await card.getByText('This works now, but could not be saved.').waitFor()
  await card.getByText('24°').waitFor()
})

const withSwitch = { mode: 'switch', scanMs: SCAN_MS }
const saved = (page) => page.evaluate(() => JSON.parse(localStorage.voxen))

describe('nobody can be locked out by choosing what does not work', { concurrency: true }, () => {
  const input = (page) => page.getAttribute('.header [data-direct]', 'aria-label')
  const ways = {
    'a press of the old switch': (page) => page.keyboard.press('Space'),
    'a click of a mouse that lies still': async (page) => {
      await page.mouse.down()
      await page.mouse.up()
      assert.equal(await page.getByRole('button', { name: 'Yes, keep it' }).count(), 0)
      await page.clock.runFor(31000)
    },
    'a tap on "No, go back"': (page) => page.getByRole('button', { name: 'No, go back' }).tap({ position: { x: 60, y: 40 } }),
    'a reload': (page) => page.reload(),
    '30 seconds': (page) => page.clock.runFor(31000),
  }
  for (const [way, act] of Object.entries(ways)) for (const other of ['Head tilt with the headset', 'Touch finger or mouse']) {
    test(`${way} brings the switch back from "${other}"`, async () => {
      const page = await open('settings/control', withSwitch)
      await page.mouse.move(300, 700) // where "Yes, keep it" would be
      await choose(page, `Input: ${other}`)
      assert.notEqual(await input(page), 'Settings. Input: One switch')
      await act(page)
      await page.waitForSelector('[data-here]')
      assert.equal(await input(page), 'Settings. Input: One switch')
    })
  }

  test('a finger on "No, go back" goes back, also when the switch is tried instead of the head', async () => {
    const page = await open('settings/control', { mode: 'head' })
    await page.getByRole('button', { name: 'Input: One switch button, key or tap' }).tap()
    await page.getByRole('button', { name: 'No, go back' }).tap()
    await page.locator('.large-text').waitFor({ state: 'detached', timeout: 2000 })
    assert.equal(await input(page), 'Settings. Input: Head tilt')
  })

  test('the question keeps the input, also if another page opens behind it', async () => {
    const page = await open('settings/control', { mode: 'head' })
    await page.getByRole('button', { name: 'Input: One switch button, key or tap' }).click()
    await page.evaluate(() => (location.hash = '#/speak'))
    await page.getByRole('heading', { name: 'Speak' }).waitFor()
    await page.keyboard.press('Escape')
    await page.locator('.large-text').waitFor({ state: 'detached', timeout: 2000 })
    assert.equal(await page.evaluate(() => location.hash), '#/speak')
  })

  test('a hand that shakes does not keep anything', async () => {
    const page = await open('settings/control', { mode: 'head' })
    await page.getByRole('button', { name: 'Input: One switch button, key or tap' }).tap()
    const yes = page.getByRole('button', { name: 'Yes, keep it' })
    await page.clock.runFor(900)
    await yes.tap()
    assert.equal(await yes.count(), 1)
    await page.clock.runFor(200)
    await yes.tap()
    await yes.waitFor({ state: 'detached', timeout: 2000 })
  })

  test('reading the question is no answer', async () => {
    const page = await open('settings/control', { mode: 'head' })
    const hold = await wearHeadset(page)
    await page.getByRole('button', { name: 'Select with: Middle' }).click()
    await hold('LEFT', 300)
    await hold('CENTER', 4000)
    assert.equal(await page.getByRole('button', { name: 'Yes, keep it' }).count(), 1)
  })

  test('every change has to show again that it works', async () => {
    const page = await open('settings/control', { mode: 'head' })
    const hold = await wearHeadset(page)
    const yes = page.getByRole('button', { name: 'Yes, keep it' })
    await page.getByRole('button', { name: 'Select with: Up' }).click()
    await hold('LEFT', 300)
    await yes.waitFor({ timeout: 2000 })
    await page.getByRole('button', { name: 'No, go back' }).click()
    await hold('CENTER', 300)
    await page.getByRole('button', { name: 'Select with: Middle' }).click()
    assert.equal(await yes.count(), 0)
    await hold('LEFT', 300)
    await hold('CENTER', 4000)
    assert.equal(await yes.count(), 1)
  })

  test('one that works can be kept', async () => {
    const page = await open('settings/control')
    await page.getByRole('button', { name: 'Input: One switch button, key or tap' }).click()
    await page.clock.runFor(1100)
    await choose(page, 'Yes, keep it')
    await page.reload()
    assert.equal(await input(page), 'Settings. Input: One switch')
  })

  test('the arrow keys can go back to "Touch"', async () => {
    const page = await open('settings/control', withSwitch)
    await choose(page, 'Input: Touch finger or mouse')
    for (const key of ['ArrowLeft', 'ArrowLeft']) await page.keyboard.press(key)
    await page.clock.runFor(1100)
    await page.keyboard.press('Enter')
    await page.reload()
    assert.equal(await input(page), 'Settings. Input: Touch')
  })

  const risky = { 'Select with: Up': {}, 'Use standard values': {}, 'Resting pointer: Off': { rest: true } }
  for (const [name, settings] of Object.entries(risky)) {
    test(`"${name}" goes back by itself`, async () => {
      const page = await open('settings/control', { mode: 'head', head: { selectBy: 'LEFT' }, ...settings })
      const before = await saved(page)
      await page.getByRole('button', { name }).click()
      await page.getByRole('button', { name: 'No, go back' }).waitFor()
      await page.clock.runFor(31000)
      const { mode, head, rest } = await saved(page)
      assert.deepEqual([mode, head.selectBy, rest], ['head', 'LEFT', !!before.rest])
    })
  }

  test('one step too far goes back by itself, unless a helper clicked', async () => {
    const page = await open('settings/control', { mode: 'head' })
    let tilt = { alpha: 0.5, threshold: 0.35, deadzone: 0.2 }
    await page.context().route(/\/api\/(health|head)/, (route) => {
      if (route.request().method() === 'POST') tilt = route.request().postDataJSON()
      return route.fulfill({ json: tilt })
    })
    await page.reload() // finds the server
    const values = async () => [(await saved(page)).head.holdMs, tilt.threshold]
    for (const [name, after] of Object.entries({ 'Hold time: Longer': [1200, 0.35], 'Tilt needed: More': [1000, 0.4] })) {
      await page.getByRole('button', { name }).focus()
      await page.keyboard.press('Enter')
      await page.getByRole('button', { name: 'No, go back' }).waitFor()
      assert.deepEqual(await values(), after)
      await page.clock.runFor(31000)
      assert.deepEqual(await values(), [1000, 0.35])
    }
    await page.getByRole('button', { name: 'Hold time: Longer' }).click()
    assert.equal(await page.getByRole('button', { name: 'No, go back' }).count(), 0)
    assert.deepEqual(await values(), [1200, 0.35])
  })
})

test('a tap is a press of the switch in the settings too, unless a finger opened them', async () => {
  const page = await open('settings/control', withSwitch, sizes.small)
  await choose(page, 'Back', () => page.touchscreen.tap(700, 450))
  assert.equal(await page.evaluate(() => location.hash), '#/')
  await page.locator('.header [data-direct]').tap()
  await page.getByRole('button', { name: 'Spoken focus: On' }).tap()
  assert.equal((await saved(page)).speakFocus, true)
})

test('a shaking hand presses once', async () => {
  const page = await open('phrases', withSwitch)
  await page.keyboard.press('Space')
  await page.clock.runFor(80)
  await page.keyboard.press('Space')
  assert.deepEqual(await page.evaluate(() => window.said), [])
})

test('a conversation with the AI is read aloud, and an error loses nothing', async () => {
  const page = await open('ai-chat')
  const asked = []
  const answers = [
    { json: { reply: 'How do you feel?', suggestions: ['Good', 'Tired'] } },
    { status: 502, json: { detail: 'AI chat could not answer.' } },
    { json: { reply: 'Sleep well!', suggestions: ['Thank you'] } },
  ]
  await page.context().route(/\/api\/chat/, (route) => {
    asked.push(route.request().postDataJSON().messages.map(({ role, text }) => `${role}: ${text}`))
    return route.fulfill(answers.shift())
  })
  const press = async (name) => {
    await page.getByRole('button', { name, exact: true }).click()
    await page.clock.runFor(1100)
  }
  await press('Hello')
  await page.getByText('How do you feel?').waitFor()
  await press('Write')
  await press('I am')
  await press('Send')
  await page.getByText('AI chat could not answer.').waitFor()
  await page.keyboard.press('Enter') // "Try again", which has come up where the focus was
  await page.clock.runFor(1100)
  await page.getByText('Sleep well!').waitFor()
  assert.equal(await page.evaluate(() => document.activeElement.innerText), 'Thank you')
  assert.deepEqual(asked[1], ['user: Hello', 'assistant: How do you feel?', 'user: I am'])
  assert.deepEqual(asked[2], asked[1])
  assert.deepEqual(await page.evaluate(() => window.said), ['How do you feel?', 'Sleep well!'])

  await press('New conversation')
  assert.equal(await page.getByText('Sleep well!').count(), 0)
  await press('Undo')
  await page.getByText('Sleep well!').waitFor()
  assert.deepEqual(page.errors, [])
})

test('with one switch somebody can say where it hurts, and how much', async () => {
  const page = await open('pain', { mode: 'switch', scanMs: SCAN_MS })
  for (const name of ['My back', 'Very much']) await choose(page, name)
  assert.deepEqual(await page.evaluate(() => window.said), ['My back hurts very much'])
  assert.equal(await page.locator('.message').innerText(), 'My back hurts very much')
})

test('with one switch and without a server somebody can say "I need help"', async () => {
  const page = await open('', withSwitch)
  for (const name of ['Speak', 'I need', 'help', 'Speak']) await choose(page, name)
  assert.deepEqual(await page.evaluate(() => window.said), ['I need help'])
})

test('keyboard completes prefixes, speaks, and keeps the message across screens', async () => {
  const page = await open('speak')
  await page.getByRole('button', { name: 'I need' }).click()
  await page.getByRole('button', { name: 'Keyboard' }).click()
  await page.waitForSelector('.keyboard')
  for (const key of ['w', 'a', 't']) await page.keyboard.press(key)
  await page.clock.runFor(500)
  await page.getByRole('button', { name: 'water', exact: true }).click()
  await page.getByRole('button', { name: 'Speak', exact: true }).click()
  assert.deepEqual(await page.evaluate(() => window.said), ['I need water'])
  for (const [name, text] of [['Clear', 'Type a letter or choose a word'], ['Undo', 'I need water']]) {
    await page.getByRole('button', { name }).click()
    assert.equal((await page.locator('.message').innerText()).trim(), text)
  }
  await page.getByRole('button', { name: 'Clear' }).click()
  await page.keyboard.press('x')
  await page.getByRole('button', { name: 'Delete letter' }).click()
  assert.equal(await page.getByRole('button', { name: 'Undo' }).count(), 0, 'something new was written since')
  for (const key of 'I need water') await page.keyboard.press(key)
  await page.getByRole('button', { name: 'Back' }).click()
  await page.waitForSelector('.message')
  assert.equal((await page.locator('.message').innerText()).trim(), 'I need water')
  assert.deepEqual(page.errors, [])
})

test('keyboard ignores keys and paste while covered, and Space scans in Blink mode', async () => {
  const page = await open('keyboard')
  await page.evaluate(() => (speechSynthesis.speak = (utterance) => utterance.onerror?.({ error: 'not-allowed' })))
  for (const key of ['h', 'i']) await page.keyboard.press(key)
  await page.getByRole('button', { name: 'Speak', exact: true }).click()
  const close = page.getByRole('button', { name: 'Close' })
  await close.waitFor()
  await page.clock.runFor(1100)
  await page.keyboard.press('a')
  await page.keyboard.press('Backspace')
  await page.evaluate(() => {
    const data = new DataTransfer()
    data.setData('text/plain', 'extra')
    window.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, cancelable: true }))
  })
  await page.keyboard.press('Space')
  await close.waitFor({ state: 'detached', timeout: 2000 })
  assert.equal((await page.locator('.message').innerText()).trim(), 'Hi')

  const blinking = await open('keyboard', { mode: 'blink', scanMs: SCAN_MS })
  await blinking.keyboard.press('Space')
  assert.equal((await blinking.locator('.message').innerText()).trim(), 'Type a letter or choose a word')
  assert.deepEqual(page.errors, [])
  assert.deepEqual(blinking.errors, [])
})

test('caregiver phrases, undo and pagination work on this device', async () => {
  const page = await open('settings/phrases')
  await page.getByLabel('New phrase').fill('Open the window')
  await page.getByRole('button', { name: 'Add' }).click()
  await page.getByRole('button', { name: 'Remove: Hello' }).click()
  await page.getByRole('button', { name: 'Undo' }).click()
  await page.goto(server.resolvedUrls.local[0] + '#/phrases')
  await page.waitForSelector('[data-here]')
  await page.getByRole('button', { name: 'Next' }).click()
  await page.getByRole('button', { name: 'Open the window' }).click()
  assert.deepEqual(await page.evaluate(() => window.said), ['Open the window'])
  assert.deepEqual(page.errors, [])
})

test('a long phrase fits on its tile, and on a phone at least its beginning', async () => {
  for (const size of [sizes.laptop, sizes.phone]) {
    const page = await open('phrases', {}, size)
    await page.evaluate(() => localStorage.setItem('voxen-phrases', JSON.stringify(Array(12).fill('Please ask the nurse whether I can have my medicine before lunch today, yes'))))
    await page.reload()
    await page.locator('.tile').nth(11).waitFor()
    const [tile, text] = await Promise.all(['.tile', '.tile-label'].map((part) => page.locator(part).first().boundingBox()))
    assert.ok(text.y > tile.y, 'the beginning')
    if (size === sizes.laptop) assert.ok(text.y + text.height < tile.y + tile.height, 'the end')
  }
})

test('removing, undoing or importing while editing does not overwrite another phrase, and undo does not lose later changes', async () => {
  const page = await open('settings/phrases')
  // Removing an earlier phrase shifts the edited phrase's index, so Save updates the right one.
  await page.getByRole('button', { name: 'Edit: Please come here' }).click()
  await page.getByLabel('Edit phrase').fill('Please come now')
  await page.getByRole('button', { name: 'Remove: I cannot breathe well' }).click()
  await page.getByRole('button', { name: 'Save' }).click()
  let items = await page.locator('.phrase-text').allInnerTexts()
  assert.equal(items[0], 'Please come now')
  assert.equal(items[1], 'I am not comfortable')

  // Saving the edit was a later change, so Undo is no longer offered (it would have lost the edit).
  assert.equal(await page.getByRole('button', { name: 'Undo' }).count(), 0)

  // Removing a phrase and then adding a new one forgets Undo so the new phrase cannot be lost.
  await page.getByRole('button', { name: 'Remove: Yes' }).click()
  assert.equal(await page.getByRole('button', { name: 'Undo' }).count(), 1)
  await page.getByLabel('New phrase').fill('Bring water')
  await page.getByRole('button', { name: 'Add' }).click()
  assert.equal(await page.getByRole('button', { name: 'Undo' }).count(), 0)

  // Undo while editing closes the editor instead of keeping a stale index.
  await page.getByRole('button', { name: 'Remove: Hello' }).click()
  await page.getByRole('button', { name: 'Edit: No' }).click()
  await page.getByRole('button', { name: 'Undo' }).click()
  assert.equal(await page.getByLabel('Edit phrase').count(), 0)

  // Import while editing also closes the editor.
  await page.getByRole('button', { name: 'Edit: Hello' }).click()
  await page.locator('input[type="file"]').setInputFiles({
    name: 'phrases.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('One\nTwo\n'),
  })
  await page.getByText('Two', { exact: true }).waitFor() // reading a file takes real time
  assert.equal(await page.getByLabel('Edit phrase').count(), 0)
  assert.deepEqual(await page.locator('.phrase-text').allInnerTexts(), ['One', 'Two'])
  assert.deepEqual(page.errors, [])
})

test('scanning waits while a helper types, and goes on when the text field is forgotten', async () => {
  const page = await open('settings/phrases', { mode: 'switch', scanMs: SCAN_MS })
  const field = page.getByLabel('New phrase')
  await page.mouse.move(5, 5)
  await field.hover()
  await field.click()
  for (const word of ['Open ', 'the ', 'window']) {
    await page.keyboard.type(word)
    await page.clock.runFor(4 * SCAN_MS)
  }
  assert.equal(await field.inputValue(), 'Open the window')
  await page.keyboard.press('Enter')
  await page.getByText('Open the window').waitFor()
  await page.getByRole('button', { name: 'Edit: Open the window' }).click()
  await page.keyboard.type('!')
  assert.equal(await page.getByLabel('Edit phrase').inputValue(), 'Open the window!')
  await page.clock.runFor(30000)
  assert.equal(await page.evaluate(() => document.activeElement.tagName), 'BUTTON')
})

test('voice settings load late voices and status reflects /api/health honestly', async () => {
  const page = await open('settings/voice')
  await page.evaluate(() => {
    speechSynthesis.getVoices = () => [{ voiceURI: 'online-en', name: 'Cloud', lang: 'en-US', localService: false }]
    speechSynthesis.dispatchEvent(new Event('voiceschanged'))
  })
  await page.getByText('Needs the internet. Every sentence goes to the maker of this voice.').waitFor()
  await page.evaluate(() => {
    speechSynthesis.getVoices = () => [
      { voiceURI: 'bg', name: 'Ivan', lang: 'bg-BG', localService: true },
      { voiceURI: 'en-1', name: 'Clara', lang: 'en-GB', localService: true },
    ]
    speechSynthesis.dispatchEvent(new Event('voiceschanged'))
  })
  const firstVoice = await page.locator('select option').nth(1).textContent()
  assert.match(firstVoice, /Clara/)
  await page.locator('select').selectOption('en-1')
  await page.getByRole('button', { name: 'Hear voice' }).click()
  assert.equal((await page.evaluate(() => window.said)).length, 1)

  await page.unroute(/\/api\//)
  await page.routeWebSocket(/\/ws\//, () => {})
  await page.route(/\/api\/health/, (route) => route.fulfill({
    json: { store: 'memory', suggestions: 'ready', gaze: 'off', camera: false, head: true, sms: false, chat: true },
  }))
  await page.getByRole('button', { name: 'Status' }).click()
  await page.waitForSelector('.status-state')
  const text = await page.locator('.cards').innerText()
  assert.match(text, /forgotten when Voxen closes/i)
  assert.match(text, /Head sensor[\s\S]*Connected/i)
  assert.match(text, /AI chat[\s\S]*Configured/i)
  assert.deepEqual(page.errors, [])
})

test('denied webcam access cannot trap someone in calibration or confirm blink by keyboard', async () => {
  const page = await open('settings/calibration', { mode: 'webcam' })
  await page.getByText('Allow camera access', { exact: false }).waitFor()
  await page.getByText('Centre again').click()
  assert.equal(await page.locator('.look-here').count(), 0)
  await page.getByText('Start calibration').click()
  await page.clock.runFor(16000)
  assert.equal(await page.locator('.guide').count(), 0)
  await page.getByText('Control', { exact: true }).click()
  await page.getByRole('button', { name: 'Input: Blink with the webcam' }).click()
  await page.clock.runFor(5000)
  assert.equal(await page.getByText('Yes, keep it').count(), 0)
  await page.clock.runFor(41000)
  assert.equal(await page.getAttribute('.header [data-direct]', 'aria-label'), 'Settings. Input: Eyes')
  assert.deepEqual(page.errors, [])
})

test('eye camera checks all six steps and drops an unanswered trial', async () => {
  const page = await open('settings/calibration')
  await page.context().route('**/api/health', (route) => route.fulfill({ json: { gaze: 'ready' } }))
  await page.context().route('**/api/calibration', (route) => route.fulfill({ json: {} }))
  const commands = []
  await page.context().routeWebSocket('**/ws/calibration', (socket) => {
    socket.onMessage((data) => {
      commands.push(JSON.parse(data))
      socket.send(JSON.stringify({ trial: commands.length === 12 }))
    })
    socket.onClose(() => commands.push('closed'))
  })
  await page.reload()
  await page.getByText('Calibrate eye camera').click({ timeout: 5000 })
  const steps = ['CENTER', 'LEFT', 'RIGHT', 'UP', 'DOWN', 'CLOSED']
  for (let i = 0; i < 40 && commands.length < 12; i++) await page.clock.runFor(1000)
  assert.deepEqual(commands, [...steps, ...steps])
  await page.getByText('No, go back').waitFor({ timeout: 3000 })
  await page.clock.runFor(31000)
  assert.equal(commands.at(-1), 'closed')
  assert.equal((await saved(page)).before, '')
  await page.close()
})

test('calibration guide offers Help by keys and switch, and begins again after closing the alarm', async () => {
  const page = await open('settings/calibration', { mode: 'webcam' })
  await page.getByText('Start calibration').click()
  await page.locator('.guide').waitFor()
  const help = page.locator('.guide button[data-tone=danger]', { hasText: 'Help' })
  await help.waitFor({ timeout: 2000 })
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('Enter')
  await page.getByText('SMS in 5 s').waitFor()
  await page.clock.runFor(1100)
  await page.getByRole('button', { name: 'Cancel' }).click()
  await page.locator('.alarm').waitFor({ state: 'detached', timeout: 2000 })
  await page.locator('.guide').waitFor({ timeout: 2000 })
  assert.deepEqual(page.errors, [])
})

test('eye camera can cancel Help and restart the guide', async () => {
  const page = await open('settings/calibration', { mode: 'eyeCamera' })
  await page.context().route('**/api/**', (route) => route.fulfill({ json: {} }))
  const eyes = new Set()
  const steps = []
  await page.context().routeWebSocket('**/ws/predict', (socket) => {
    eyes.add(socket)
    socket.onClose(() => eyes.delete(socket))
  })
  await page.context().routeWebSocket('**/ws/calibration', (socket) => {
    socket.onMessage((data) => steps.push(JSON.parse(data)))
  })
  await page.reload()
  await page.getByText('Calibrate eye camera').click({ timeout: 5000 })
  await page.getByText('Look at the middle').waitFor()
  await page.locator('.guide').getByText('Help').click()
  await page.getByText('SMS in 5 s').waitFor()
  await page.clock.runFor(1100)
  for (let i = 0; i < 40; i++) {
    for (const eye of eyes) eye.send(JSON.stringify({ name: i < 10 ? 'CENTER' : 'RIGHT' }))
    await page.clock.runFor(50)
  }
  await page.locator('.alarm').waitFor({ state: 'detached', timeout: 2000 })
  await page.getByText('Look at the middle').waitFor({ timeout: 2000 })
  assert.deepEqual(steps, ['CENTER', 'CENTER'])
  await page.close()
})

test('removing eye calibration keeps the chosen head input without a trial', async () => {
  const page = await open('settings/calibration', { mode: 'head' })
  await page.context().route('**/api/health', (route) => route.fulfill({ json: {} }))
  await page.context().route('**/api/calibration', (route) => route.fulfill({ json: { saved: true } }))
  await page.context().routeWebSocket('**/ws/calibration', (socket) => {
    socket.onMessage((data) => socket.send(JSON.stringify(JSON.parse(data) === 'remove' ? { trial: true } : { kept: true })))
  })
  await page.reload()
  await page.getByText('Remove calibration').click({ timeout: 5000 })
  await page.getByText('Calibration removed.').waitFor({ timeout: 2000 })
  assert.deepEqual(await saved(page), { mode: 'head' })
  await page.close()
})

test('lost connection during recognition leaves Try again available', async () => {
  const page = await open('settings/calibration', { mode: 'webcam' })
  await page.context().route('**/api/**', (route) => route.fulfill({ json: {} }))
  let socket
  await page.context().routeWebSocket('**/ws/calibration', (opened) => {
    socket = opened
    socket.onMessage(() => socket.send('{}'))
  })
  await page.reload()
  await page.getByText('Allow camera access', { exact: false }).waitFor()
  await page.getByText('Calibrate eye camera').click()
  await page.getByText('Open your eyes').waitFor({ timeout: 3000 })
  await page.clock.runFor(900)
  await page.getByText('Recognized', { exact: true }).waitFor({ timeout: 3000 })
  assert.equal(await page.locator('.guide-field strong').innerText({ timeout: 1500 }), '✓')
  await socket.close()
  await page.getByText('Try again', { exact: true }).waitFor({ timeout: 3000 })
  await page.clock.runFor(1100)
  assert.equal(await page.getByText('Try again', { exact: true }).count(), 1)
  await page.clock.runFor(15000)
  assert.equal(await page.locator('.guide').count(), 0)
  await page.close()
})

test('old even frame counts can step to odd counts', async () => {
  const page = await open('settings/calibration')
  await page.context().route('**/api/**', (route) => route.fulfill({ json: { stable_window_size: 6 } }))
  await page.reload()
  await page.getByText('Show camera').click()
  const card = page.locator('.card', { hasText: 'Frames to compare' })
  for (const [button, value] of [[1, '7'], [0, '5'], [0, '3']]) {
    await card.locator('button').nth(button).click()
    assert.equal(await card.locator('output').innerText(), value)
  }
  await page.close()
})
