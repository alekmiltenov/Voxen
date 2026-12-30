// Can somebody who has nothing but a webcam set it up without help, and then say something? The real face model looks at
// a drawn person. It cannot be hurried, so this takes a minute. Needs Chrome and the built app.

import assert from 'node:assert/strict'
import { after, describe, test } from 'node:test'
import { chromium } from 'playwright-core'
import { preview } from 'vite'
import { drawnPerson } from './drawnPerson.js'

const server = await preview({ preview: { host: '127.0.0.1', port: 0 } })
const app = server.resolvedUrls.local[0]
const chrome = await chromium.launch({ channel: 'chrome' })
after(() => Promise.all([chrome.close(), server.close()]))

async function open() {
  const page = await chrome.newPage({ viewport: { width: 1366, height: 768 } })
  page.problems = []
  page.on('pageerror', (error) => page.problems.push(error.message))
  await page.route((url) => url.protocol.startsWith('http') && !url.href.startsWith(app), (route) => {
    page.problems.push(`asked the internet for ${route.request().url()}`)
    return route.abort()
  })
  await page.route(/\/api\//, (route) => route.abort())
  await page.addInitScript(drawnPerson)
  await page.addInitScript(() => {
    localStorage.voxen ??= JSON.stringify({ scanMs: 3000 })
    new MutationObserver(() => (window.movedAt = performance.now())).observe(document, { subtree: true, attributeFilter: ['data-here'] })
    window.said = []
    speechSynthesis.getVoices = () => [{ name: 'Test', lang: 'en-US', localService: true }]
    speechSynthesis.speak = ({ text }) => text && window.said.push(text)
    window.SpeechSynthesisUtterance = function (text) { this.text = text }
  })
  await page.goto(`${app}#/settings/control`)
  return page
}

// What the person waits for. These run in the page.
const isLit = (name) => [...document.querySelectorAll('[data-here]')].some((tile) => !tile.closest('[inert]') && tile.innerText === name)
const lightsUp = (name) => {
  const tiles = [...document.querySelectorAll('button:enabled')].filter((tile) => !tile.closest('[inert]'))
  const isNew = performance.now() - window.movedAt < 1000 // otherwise the light may move on before the eyes are open again
  return tiles.some((tile) => tile.dataset.here && tile.innerText === name) && (isNew || tiles.every((tile) => tile.dataset.here))
}
const isAsked = () => document.querySelector('[role=dialog]').innerText.includes('Yes, keep it')
const isKept = () => !document.querySelector('[role=dialog]')
const isWritten = () => document.querySelector('.message').innerText === 'I'
const isSaid = () => window.said.at(-1) === 'I'

async function hold(page, goal, until, name) {
  await page.evaluate((goal) => (window.goal = goal), goal)
  await page.waitForFunction(until, name)
  await page.evaluate(() => (window.goal = {}))
  await page.waitForTimeout(700)
}

const openSpeak = async (page) => {
  await page.evaluate(() => (location.hash = '#/speak'))
  await page.locator('.message').waitFor()
}

const lookOrTurn = ({ left, right, up }) => async (page) => {
  await hold(page, up, isAsked)
  await hold(page, left, isLit, 'Yes, keep it')
  await hold(page, right, isKept)
  await openSpeak(page)
  await hold(page, right, isWritten)
  await hold(page, up, isLit, 'Speak')
  await hold(page, right, isSaid)
}

// The single switch: when the tile lights up, first for its row, then for the tile itself.
async function blinkAt(page, name, until) {
  while (!(await page.evaluate(until))) {
    await page.waitForFunction(lightsUp, name)
    await page.evaluate(() => window.blink())
  }
}
async function blink(page) {
  await page.evaluate(() => window.blink())
  await blinkAt(page, 'Yes, keep it', isKept)
  await openSpeak(page)
  await blinkAt(page, 'I', isWritten)
  await blinkAt(page, 'Speak', isSaid)
}

const ways = {
  Eyes: lookOrTurn({ left: { lookX: -1 }, right: { lookX: 1 }, up: { lookY: 1 } }),
  Head: lookOrTurn({ left: { turn: -14 }, right: { turn: 14 }, up: { nod: 10 } }),
  Blink: blink,
}

describe('the webcam is enough', { concurrency: true }, () => {
  for (const [name, use] of Object.entries(ways)) {
    test(name, { timeout: 150000 }, async () => {
      const page = await open()
      // The only two clicks of a helper.
      await page.getByRole('button', { name: `Input: ${name} with the webcam` }).click()
      await page.getByRole('button', { name: 'Calibrate' }).click()
      await page.locator('.guide').waitFor()
      await page.locator('.guide').waitFor({ state: 'detached', timeout: 90000 })
      await use(page)
      assert.deepEqual(page.problems, [])
    })
  }
})
