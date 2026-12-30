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
  const context = await chrome.newContext({ viewport: { width, height } })
  // Never reaches a server that happens to run: nobody may get an SMS from a test.
  await context.route(/\/api\//, (route) => route.abort())
  await context.addInitScript((saved) => {
    localStorage.setItem('voxen', JSON.stringify(saved))
    window.said = []
    speechSynthesis.getVoices = () => [{ name: 'Test', lang: 'en-US', localService: true }]
    speechSynthesis.speak = ({ text }) => text && window.said.push(text)
    window.SpeechSynthesisUtterance = function (text) { this.text = text }
    window.nameOf = (button) => (button.ariaLabel ?? button.innerText).replace(/\s+/g, ' ').trim()
    // The header of the home screen only repeats the Settings tile, for a helper with a mouse.
    window.buttons = () => [...document.querySelectorAll('button:enabled')].filter((button) => location.hash !== '#/' || !button.closest('.header'))
    window.lit = () => buttons().flatMap((button, i) => (button.dataset.here ? i : []))
  }, settings)
  const page = await context.newPage()
  page.errors = []
  page.on('pageerror', (error) => page.errors.push(error.message))
  await page.clock.install()
  await page.goto(server.resolvedUrls.local[0] + '#/' + screen)
  await page.waitForSelector('[data-here]')
  return page
}

async function assertAll(page, reached) {
  const missed = await page.evaluate((reached) => buttons().filter((_, i) => !reached.includes(i)).map(nameOf), [...reached])
  assert.deepEqual(missed, [], 'not reached')
  assert.deepEqual(page.errors, [])
}

const lit = (page) => page.evaluate(() => window.lit())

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

test('with one switch and without a server somebody can say "I need help"', async () => {
  const page = await open('', { mode: 'switch', scanMs: SCAN_MS })
  // Waits until it lights up and presses, first for the row, then for the button.
  async function choose(name) {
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
  for (const name of ['Speak', 'I need', 'help', 'Speak']) await choose(name)
  assert.deepEqual(await page.evaluate(() => window.said), ['I need help'])
})
