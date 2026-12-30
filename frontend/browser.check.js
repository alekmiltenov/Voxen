// Can somebody who has only arrow keys, or only one switch, use every button on every screen? Can they read it from
// a bed? Needs Chrome and the built app: npm run build && npm run check
/* global buttons, nameOf */

import assert from 'node:assert/strict'
import { after, describe, test } from 'node:test'
import { chromium } from 'playwright-core'
import { preview } from 'vite'

const screens = ['', 'speak', 'phrases', 'food-and-drink', 'pain', 'pain/left-arm', 'ai-chat', 'ai-chat/write', 'emergency', 'settings/control']
// The alarm has no address, it covers the screen where somebody chose Emergency. What it says, and after how long:
const alarms = { 'SMS in 5 s': 500, 'SMS was NOT sent': 7000 }
const sizes = { laptop: [1366, 768], small: [1024, 600], tablet: [800, 1280], phone: [390, 844] }
const SCAN_MS = 1200

const server = await preview({ preview: { port: 0 } })
const chrome = await chromium.launch({ channel: 'chrome' })
after(() => Promise.all([chrome.close(), server.close()]))

async function open(screen, settings = {}, [width, height] = sizes.laptop) {
  const context = await chrome.newContext({ viewport: { width, height } })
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
  }, settings)
  const page = await context.newPage()
  page.errors = []
  page.on('pageerror', (error) => page.errors.push(error.message))
  await page.clock.install()
  await page.goto(server.resolvedUrls.local[0] + '#/' + (alarms[screen] ? '' : screen))
  await page.waitForSelector('[data-here]')
  if (alarms[screen]) {
    await page.evaluate(() => document.querySelector('[data-tone=danger]').click())
    await page.clock.runFor(alarms[screen])
    await page.getByText(screen).waitFor()
  }
  return page
}

async function assertAll(page, reached) {
  const missed = await page.evaluate((reached) => buttons().filter((_, i) => !reached.includes(i)).map(nameOf), [...reached])
  assert.deepEqual(missed, [], 'not reached')
  assert.deepEqual(page.errors, [])
}

const lit = (page) => page.evaluate(() => window.lit())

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

for (const screen of [...screens, ...Object.keys(alarms)]) {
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
          const places = [...document.querySelectorAll('button')].filter((button) => button.checkVisibility()).map((button) => ({ name: nameOf(button), button, box: button.getBoundingClientRect() }))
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
      await page.mouse.move(x + width - 5, y + 40)
      await page.mouse.move(x + width - 4, y + 40)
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

    await tile(page, 'Try again').click()
    await page.getByText('Sending the SMS').waitFor()
    await page.reload()
    await page.getByText('Nobody knows whether the SMS went out').waitFor()
    assert.equal(requests.length, 1)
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
    await page.clock.runFor(1000)
    await page.getByText('The browser stays silent until the first click or key').waitFor()
    await page.mouse.click(5, 5)
    await page.waitForFunction(() => window.siren.state === 'running')
    await page.clock.runFor(8000)
    await page.getByText('This browser has no voice').waitFor()
    assert.match(await news(page), /SMS was NOT sent/)
    assert.equal(await page.locator('.large-text').count(), 1)
  })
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
  const page = await open('', { mode: 'switch', scanMs: SCAN_MS })
  for (const name of ['Speak', 'I need', 'help', 'Speak']) await choose(page, name)
  assert.deepEqual(await page.evaluate(() => window.said), ['I need help'])
})
