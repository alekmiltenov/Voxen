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
  await context.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = async () => { throw new DOMException('', 'NotAllowedError') }
  })
  const page = await context.newPage()
  page.errors = []
  page.on('pageerror', (error) => page.errors.push(error.message))
  await page.clock.install()
  await page.goto(server.resolvedUrls.local[0] + '#/' + screen)
  await page.waitForSelector('[data-here]')
  // From now on time passes only when a test says so. Otherwise the result would depend on how busy the computer is.
  await page.clock.pauseAt(await page.evaluate(() => Date.now() + 1000))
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

  test('one that works can be kept', async () => {
    const page = await open('settings/control')
    await page.getByRole('button', { name: 'Input: One switch button, key or tap' }).click()
    await choose(page, 'Yes, keep it')
    await page.reload()
    assert.equal(await input(page), 'Settings. Input: One switch')
  })

  test('the arrow keys can go back to "Touch"', async () => {
    const page = await open('settings/control', withSwitch)
    await choose(page, 'Input: Touch finger or mouse')
    for (const key of ['ArrowLeft', 'ArrowLeft', 'Enter']) await page.keyboard.press(key)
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
    await page.clock.runFor(20000) // finds the server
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
