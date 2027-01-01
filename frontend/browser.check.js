// Can somebody who has only arrow keys, or only one switch, use every button on every screen? Can they read it from
// a bed? Needs Chrome and the built app: npm run build && npm run check
/* global buttons, nameOf */

import assert from 'node:assert/strict'
import { after, describe, test } from 'node:test'
import { chromium } from 'playwright-core'
import { preview } from 'vite'

const screens = ['', 'speak', 'phrases', 'food-and-drink', 'emergency', 'settings/control']
const sizes = { laptop: [1366, 768], small: [1024, 600], tablet: [800, 1280], phone: [390, 844] }
const SCAN_MS = 1200

const server = await preview({ preview: { port: 0 } })
const chrome = await chromium.launch({ channel: 'chrome' })
after(() => Promise.all([chrome.close(), server.close()]))

async function open(screen, settings = {}, [width, height] = sizes.laptop) {
  const context = await chrome.newContext({ viewport: { width, height }, hasTouch: true })
  // Never reaches a server that happens to run: nobody may get an SMS from a test.
  await context.route(/\/api\//, (route) => route.abort())
  await context.addInitScript((saved) => {
    localStorage.voxen ??= JSON.stringify(saved)
    window.said = []
    speechSynthesis.getVoices = () => [{ name: 'Test', lang: 'en-US', localService: true }]
    speechSynthesis.speak = ({ text }) => text && window.said.push(text)
    window.SpeechSynthesisUtterance = function (text) { this.text = text }
    window.nameOf = (button) => (button.ariaLabel ?? button.innerText).replace(/\s+/g, ' ').trim()
    // The header of the home screen only repeats the Settings tile, for a helper with a mouse.
    window.buttons = () => [...document.querySelectorAll('button:enabled')]
      .filter((button) => !button.closest(location.hash === '#/' ? '.header, [inert]' : '[inert]'))
    window.lit = () => buttons().flatMap((button, i) => (button.dataset.here ? i : []))
  }, settings)
  const page = await context.newPage()
  page.errors = []
  page.on('pageerror', (error) => page.errors.push(error.message))
  await page.clock.install()
  await page.goto(server.resolvedUrls.local[0] + '#/' + screen)
  await page.waitForSelector('[data-here]')
  // From now on time passes only when a test says so. Otherwise the result would depend on how busy the computer is.
  await page.clock.pauseAt(await page.evaluate(() => Date.now() + 10000)) // more than it can take to get there
  return page
}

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

// A finger that stays on this place for some milliseconds, while something else happens.
async function touch(page, x, y, ms, meanwhile) {
  const finger = await page.context().newCDPSession(page)
  await finger.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] })
  await meanwhile()
  await page.clock.runFor(ms)
  await finger.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
}

// Until the dialog with this text has the input, which is a moment after it can be seen.
const dialog = (page, hasText) => page.locator('.large-text', { hasText, has: page.locator(':focus') }).waitFor()

async function assertAll(page, reached) {
  const missed = await page.evaluate((reached) => buttons().filter((_, i) => !reached.includes(i)).map(nameOf), [...reached])
  assert.deepEqual(missed, [], 'not reached')
  assert.deepEqual(page.errors, [])
}

const lit = (page) => page.evaluate(() => window.lit())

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

for (const screen of screens) {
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
      for (let step = 0; step < 15; step++) {
        for (const button of await lit(page)) reached.add(button)
        await page.clock.runFor(SCAN_MS)
      }
      await assertAll(page, reached)
    })

    for (const [name, size] of Object.entries(sizes)) {
      test(`nothing is cut off, hidden or too small on a ${name}`, async () => {
        const page = await open(screen, {}, size)
        assert.deepEqual(await page.evaluate(() => {
          const found = []
          const places = [...document.querySelectorAll('button')].map((button) => ({ name: nameOf(button), button, box: button.getBoundingClientRect() }))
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

test('a failed alert is shown large, also if the browser has no voice', async () => {
  const page = await open('emergency')
  await page.evaluate(() => (speechSynthesis.getVoices = () => []))
  await page.getByRole('button', { name: 'Send the alert' }).click()
  await page.clock.runFor(3000)
  assert.match(await page.locator('.large-text').innerText(), /NOT certain that the alert was sent/)
  assert.match(await page.locator('main').innerText(), /This browser has no voice[^]*NOT certain that the alert was sent/)
})

test('an alert that fails after its screen was left is still shown, also on a phone', async () => {
  const page = await open('emergency', {}, sizes.phone)
  let answer
  const asked = new Promise((resolve) => (answer = resolve))
  await page.context().route(/\/api\/emergency/, answer)
  await page.getByRole('button', { name: 'Send the alert' }).click()
  await page.getByRole('button', { name: 'Back' }).click()
  await (await asked).fulfill({ status: 502, json: { detail: `The 'To' phone number: +100, is not reachable. ${'Very long reason. '.repeat(6)}` } })
  const text = page.locator('.large-text .fit-text')
  assert.match(await text.innerText(), /^The alert was NOT sent/)
  assert.equal(await text.evaluate((box) => box.scrollHeight <= box.clientHeight), true)
})

test('a failed alert is closed only by a direction that was begun after its first second', async () => {
  const page = await open('emergency', { mode: 'head' })
  let alert
  await page.context().route(/\/api\/emergency/, (route) => (alert = route))
  const hold = await wearHeadset(page)
  await page.evaluate(() => (speechSynthesis.getVoices = () => []))
  await page.getByRole('button', { name: 'Send the alert' }).click()
  await page.evaluate(() => (location.hash = '#/speak'))
  for (const name of ['I need', 'Speak']) await page.getByRole('button', { name, exact: true }).click()
  await page.clock.runFor(4000)
  await dialog(page, 'I need') // it is about to be closed when the alert fails
  const progress = () => page.evaluate(() => Number(document.documentElement.style.getPropertyValue('--progress')))
  const fail = async () => {
    await alert.fulfill({ status: 502, json: { detail: 'Twilio could not be reached' } })
    await dialog(page, 'NOT sent')
  }
  await hold('RIGHT', 800)
  assert.ok(await progress() > 0.3)
  await fail()
  await hold('RIGHT', 2500)
  assert.match(await page.locator('.large-text').innerText({ timeout: 2000 }), /NOT sent/)
  await hold('CENTER', 300)
  await hold('RIGHT', 1500)
  assert.equal(await page.locator('.large-text').count(), 0)

  await page.evaluate(() => (location.hash = '#/emergency'))
  await page.getByRole('button', { name: 'Send the alert' }).click()
  await fail()
  await hold('CENTER', 900)
  await hold('RIGHT', 2500)
  assert.match(await page.locator('.large-text').innerText({ timeout: 2000 }), /NOT sent/)
})

test('a failed alert is not closed by a key, a finger or a resting pointer that came a little late', async () => {
  const page = await open('emergency', { rest: true })
  await page.getByRole('button', { name: 'Send the alert' }).click()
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

describe('a resting pointer selects nothing behind an alert that comes up', () => {
  async function restOn(name, page) {
    await page.mouse.move(5, 5)
    await page.getByRole('button', { name }).hover()
    await page.clock.runFor(500)
    await page.fail()
    await page.clock.runFor(3000)
    await page.keyboard.press('Escape')
    await page.locator('.large-text', { hasText: 'NOT sent' }).waitFor({ state: 'detached', timeout: 2000 })
  }

  async function openWithAlert(screen, settings, prepare = () => {}) {
    const page = await open('emergency', { rest: true, ...settings })
    await prepare(page)
    let alert
    await page.context().route(/\/api\/emergency/, (route) => (alert = route))
    page.fail = async () => {
      await alert.fulfill({ status: 502, json: { detail: 'Twilio could not be reached' } })
      await dialog(page, 'NOT sent')
    }
    await page.getByRole('button', { name: 'Send the alert' }).click()
    await page.evaluate((screen) => (location.hash = `#/${screen}`), screen)
    return page
  }

  test('on a screen', async () => {
    const page = await openWithAlert('')
    await restOn('Phrases', page)
    assert.equal(await page.evaluate(() => location.hash), '#/')
  })

  test('a finger that is down closes it neither, also if the question goes away meanwhile', async () => {
    const page = await openWithAlert('settings/control', { mode: 'head' })
    await page.getByRole('button', { name: 'Input: Touch' }).click()
    await page.clock.runFor(29000)
    await page.fail()
    const close = page.getByRole('button', { name: 'Close' })
    const { x, y } = await close.boundingBox()
    await touch(page, x + 20, y + 20, 2000, () => {})
    assert.equal(await page.getByRole('button', { name: 'No, go back' }).count(), 0)
    assert.equal(await close.count(), 1)
  })

  test('a pointer that only trembles closes it neither', async () => {
    const page = await openWithAlert('')
    await page.mouse.move(5, 5)
    await page.mouse.move(500, 690) // where "Close" comes up
    await page.fail()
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
    const page = await openWithAlert('settings/control', { mode: 'head' })
    await page.getByRole('button', { name: 'Input: Touch' }).click()
    await page.mouse.move(6, 6)
    await page.mouse.move(5, 5)
    await page.getByRole('button', { name: 'Yes, keep it' }).waitFor({ timeout: 2000 })
    await page.fail()
    await page.clock.runFor(1100)
    const { x, y } = await page.getByRole('button', { name: 'Close' }).boundingBox()
    await page.touchscreen.tap(x + 60, y + 40)
    await page.touchscreen.tap(x + 60, y + 40)
    await page.locator('.large-text', { hasText: 'NOT sent' }).waitFor({ state: 'detached', timeout: 2000 })
    const { mode, before } = await page.evaluate(() => JSON.parse(localStorage.voxen))
    assert.ok(mode === 'head' || before)
  })

  test('a tilt from before closes it neither, also if the head is back in use only now', async () => {
    const page = await openWithAlert('settings/control', { mode: 'head' }, async (page) => (page.hold = await wearHeadset(page)))
    await page.getByRole('button', { name: 'Input: Touch' }).click()
    await page.clock.runFor(28000)
    await page.fail()
    await page.hold('RIGHT', 6000)
    assert.equal(await page.getByRole('button', { name: 'No, go back' }).count(), 0)
    assert.equal(await page.locator('.large-text').count(), 1)
    await page.hold('CENTER', 300)
    await page.hold('RIGHT', 1500)
    assert.equal(await page.locator('.large-text').count(), 0)
  })

  test('a tilt that began while the headset was lost closes it neither', async () => {
    const page = await openWithAlert('', { mode: 'head' }, async (page) => (page.hold = await wearHeadset(page)))
    await page.hold('CENTER', 300)
    await page.fail()
    await page.hold('CENTER', 100)
    await page.clock.runFor(1000) // then the server says that the sensor is lost
    await page.hold('NONE', 50)
    await page.clock.runFor(1000)
    await page.hold('RIGHT', 3000)
    assert.equal(await page.locator('.large-text').count(), 1)
  })

  test('in a question', async () => {
    const page = await openWithAlert('settings/control', { mode: 'head' })
    await page.getByRole('button', { name: 'Input: Touch' }).click()
    await page.mouse.move(6, 6)
    await restOn('Yes, keep it', page)
    assert.equal(await page.getByRole('button', { name: 'No, go back' }).count(), 1)
  })
})

test('no sentence covers an alert that may have failed', async () => {
  const page = await open('emergency')
  await page.evaluate(() => (speechSynthesis.getVoices = () => []))
  let answer
  const asked = new Promise((resolve) => (answer = resolve))
  await page.context().route(/\/api\/emergency/, answer)
  await page.getByRole('button', { name: 'Send the alert' }).click()
  await page.evaluate(() => (location.hash = '#/speak'))
  for (const name of ['I need', 'help', 'Speak']) await page.getByRole('button', { name, exact: true }).click()
  await (await asked).fulfill({ status: 504, json: { detail: 'Twilio did not answer.' } })
  await page.locator('.large-text').waitFor()
  await page.clock.runFor(3000)
  assert.match(await page.locator('.large-text').innerText(), /Twilio did not answer[^]*NOT certain that the alert was sent/)
})

test('a sentence that the browser refuses to say is shown large', async () => {
  const page = await open('speak')
  // Chrome does so inside speak() until the first click or key, which somebody who looks or tilts never makes.
  await page.evaluate(() => (speechSynthesis.speak = (utterance) => utterance.onerror?.({ error: 'not-allowed' })))
  for (const name of ['I need', 'help', 'Speak']) await page.getByRole('button', { name, exact: true }).click()
  assert.match(await page.locator('.large-text').innerText({ timeout: 2000 }), /until the first click or key[^]*I need help/)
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
    await page.getByRole('button', { name: 'I need', exact: true, includeHidden: true }).waitFor()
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

test('with one switch and without a server somebody can say "I need help"', async () => {
  const page = await open('', withSwitch)
  for (const name of ['Speak', 'I need', 'help', 'Speak']) await choose(page, name)
  assert.deepEqual(await page.evaluate(() => window.said), ['I need help'])
})
