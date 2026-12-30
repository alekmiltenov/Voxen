// Can somebody who has only arrow keys, or only one switch, use every button on every screen? Can they read it from
// a bed? Needs Chrome and the built app: npm run build && npm run check
/* global buttons, nameOf */

import assert from 'node:assert/strict'
import { after, describe, test } from 'node:test'
import { chromium } from 'playwright-core'
import { preview } from 'vite'

const screens = [
  '', 'speak', 'keyboard', 'phrases', 'food-and-drink', 'emergency',
  'settings/control', 'settings/calibration', 'settings/phrases', 'settings/voice', 'settings/status',
]
const sizes = { laptop: [1366, 768], small: [1024, 600], tablet: [800, 1280], phone: [390, 844] }
const SCAN_MS = 1200

const server = await preview({ preview: { host: '127.0.0.1', port: 0 } })
const chrome = await chromium.launch({ channel: 'chrome' })
after(() => Promise.all([chrome.close(), server.close()]))

async function open(screen, settings = {}, [width, height] = sizes.laptop) {
  const context = await chrome.newContext({ viewport: { width, height } })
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
  await context.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = async () => { throw new DOMException('', 'NotAllowedError') }
  })
  const page = await context.newPage()
  page.errors = []
  page.on('pageerror', (error) => page.errors.push(error.message))
  await page.clock.install()
  await page.goto(server.resolvedUrls.local[0] + '#/' + screen)
  await page.waitForSelector('[data-here]')
  return page
}

const lit = (page) => page.evaluate(() => window.lit())
const missed = (page, reached) =>
  page.evaluate((reached) => buttons().filter((_, i) => !reached.includes(i)).map(nameOf), [...reached])

async function assertAll(page, reached) {
  assert.deepEqual(await missed(page, reached), [], 'not reached')
  assert.deepEqual(page.errors, [])
}

// With one switch: waits until the button lights up and presses, first for its row, then for the button itself.
async function choose(page, name) {
  for (const alone of [false, true]) {
    for (let step = 0; ; step++) {
      assert.ok(step < 20, `${name} never lights up`)
      const names = await page.evaluate(() => window.lit().map((i) => nameOf(buttons()[i])))
      if (names.includes(name) && (!alone || names.length === 1)) break
      await page.clock.runFor(SCAN_MS)
    }
    await page.keyboard.press('Space')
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
      for (let step = 0; step < 40 && (await missed(page, reached)).length; step++) {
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

test('nothing covers the result of an alert, also if the browser has no voice', async () => {
  const page = await open('emergency')
  await page.evaluate(() => (speechSynthesis.getVoices = () => []))
  await page.getByRole('button', { name: 'Send the alert' }).click()
  await page.clock.runFor(3000)
  assert.equal(await page.locator('.large-text').count(), 0)
  assert.match(await page.locator('main').innerText(), /This browser has no voice[^]*NOT certain that the alert was sent/)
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
  await page.clock.runFor(20000) // finds the server
  const card = page.locator('.card', { hasText: 'Tilt needed' })
  assert.match(await card.innerText(), /20°/)
  await card.getByRole('button').last().click()
  await card.getByText('This works now, but could not be saved.').waitFor()
  await card.getByText('24°').waitFor()
})

describe('nobody can be locked out by choosing an input that does not work', { concurrency: true }, () => {
  const withSwitch = { mode: 'switch', scanMs: SCAN_MS }
  const input = (page) => page.getAttribute('.header [data-direct]', 'aria-label')
  const ways = {
    'a press of the old switch': (page) => page.keyboard.press('Space'),
    'a click of a mouse that lies still': async (page) => {
      await page.mouse.down()
      await page.mouse.up()
      assert.equal(await page.getByRole('button', { name: 'Yes, keep it' }).count(), 0)
      await page.clock.runFor(31000)
    },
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

  test('one that works can be kept', async () => {
    const page = await open('settings/control')
    await page.getByRole('button', { name: 'Input: One switch button, key or tap' }).click()
    await choose(page, 'Yes, keep it')
    await page.reload()
    assert.equal(await input(page), 'Settings. Input: One switch')
  })
})

test('with one switch and without a server somebody can say "I need help"', async () => {
  const page = await open('', { mode: 'switch', scanMs: SCAN_MS })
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
  await page.getByRole('button', { name: 'Back' }).click()
  await page.waitForSelector('.message')
  assert.equal((await page.locator('.message').innerText()).trim(), 'I need water')
  assert.deepEqual(page.errors, [])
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
