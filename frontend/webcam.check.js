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

async function open(screen = 'settings/control', settings = {}) {
  const page = await chrome.newPage({ viewport: { width: 1366, height: 768 } })
  page.problems = []
  page.on('pageerror', (error) => page.problems.push(error.message))
  await page.route((url) => url.protocol.startsWith('http') && !url.href.startsWith(app), (route) => {
    page.problems.push(`asked the internet for ${route.request().url()}`)
    return route.abort()
  })
  await page.route(/\/api\//, (route) => route.abort())
  await page.addInitScript(drawnPerson)
  await page.addInitScript((saved) => {
    localStorage.voxen ??= JSON.stringify({ scanMs: 3000, ...saved })
    new MutationObserver(() => (window.movedAt = performance.now())).observe(document, { subtree: true, attributeFilter: ['data-here'] })
    window.said = []
    speechSynthesis.getVoices = () => [{ name: 'Test', lang: 'en-US', localService: true }]
    speechSynthesis.speak = ({ text }) => text && window.said.push(text)
    window.SpeechSynthesisUtterance = function (text) { this.text = text }
  }, settings)
  await page.goto(`${app}#/${screen}`)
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

test('a blink begun before the alarm countdown ends can finish Cancel in Blink mode, and not when eyes do not select', { timeout: 60000 }, async () => {
  // Wait until MediaPipe is loaded and actively reporting the drawn face (past SILENT_MS = 1500).
  const waitFace = (page) =>
    page.waitForFunction(() => performance.now() > 2000 && document.querySelector('.header [data-direct]') && !document.querySelector('[data-lost]'))

  // In Blink mode, closing eyes near the end of the countdown delays sending so opening them cancels.
  const lids = { open: 0.01, shut: 0.38 }
  const page = await open('', { mode: 'blink', blink: { lids } })
  await waitFace(page)
  await page.getByRole('button', { name: 'Emergency' }).click()
  await page.getByText('SMS in 1 s').waitFor({ timeout: 10000 })
  await page.waitForTimeout(300)
  await page.evaluate(() => (window.goal = { lids: 0 }))
  await page.waitForTimeout(1000)
  assert.equal(await page.getByText('SMS was NOT sent').count(), 0, 'the countdown waited for the blink to finish')
  await page.evaluate(() => (window.goal = {}))
  await page.locator('.alarm').waitFor({ state: 'detached', timeout: 5000 })
  assert.deepEqual(page.problems, [])
  await page.close()

  // Without selectBy BLINK, closing the eyes does not delay the SMS.
  const gaze = await open('', { mode: 'webcam', webcam: { selectBy: 'RIGHT', lids } })
  await waitFace(gaze)
  await gaze.getByRole('button', { name: 'Emergency' }).click()
  await gaze.getByText('SMS in 1 s').waitFor({ timeout: 10000 })
  await gaze.waitForTimeout(300)
  await gaze.evaluate(() => (window.goal = { lids: 0 }))
  await gaze.getByText('SMS was NOT sent').waitFor({ timeout: 1500 })
  assert.deepEqual(gaze.problems, [])
  await gaze.close()
})

test('calibration problem screen accepts webcam input after one second when allowed, and resumes after an alarm', { timeout: 120000 }, async () => {
  const waitFace = (page) =>
    page.waitForFunction(() => performance.now() > 2000 && document.querySelector('.header [data-direct]') && !document.querySelector('[data-lost], .look-here'))

  // Blink mode: always works on the problem screen, ignores blinks begun within its first second, and resumes after Help.
  const page = await open('settings/calibration', { mode: 'blink', scanMs: 1500, blink: { lids: { open: 0.01, shut: 0.38 } } })
  await waitFace(page)
  await page.getByRole('button', { name: 'Start calibration' }).click()
  await page.locator('.guide').waitFor()
  // Keep eyes open during "Close your eyes" so calibration reaches the problem screen.
  await page.getByText('Close your eyes').waitFor({ timeout: 10000 })
  await page.keyboard.press('ArrowLeft') // pick Stop so a single blink would trigger it if not blocked
  await page.evaluate(() => {
    const id = setInterval(() => (window.goal = {}), 25)
    window._stopHold = () => clearInterval(id)
  })
  await page.getByText('was not recognized').waitFor({ timeout: 10000 })
  await page.evaluate(() => window._stopHold())
  // A blink begun during the first second must not answer the problem screen.
  await page.evaluate(() => window.blink())
  assert.equal(await page.getByText('was not recognized').count(), 1)
  // After one second, blink can pick Help, open the alarm, cancel it, and the guide begins again.
  await page.waitForTimeout(1100)
  await blinkAt(page, 'Help', () => !!document.querySelector('.alarm'))
  await page.waitForTimeout(1200)
  await page.evaluate(() => window.blink())
  await page.locator('.alarm').waitFor({ state: 'detached', timeout: 5000 })
  await page.getByText('Keep your eyes open').waitFor({ timeout: 10000 })
  assert.deepEqual(page.problems, [])
  await page.close()

  // Eyes mode with a prior working calibration stays quiet while recording, then lets the user choose on the problem screen.
  const pt = (x, y) => ({ x, y, dx: 0.002, dy: 0.002, open: 0.01 })
  // The middle was somewhere else when it was calibrated. Otherwise resting would count as looking left.
  const calibrated = { CENTER: pt(0.2, 0), LEFT: pt(-0.3, 0), RIGHT: pt(0.3, 0), UP: pt(0, -0.3), DOWN: pt(0, 0.3) }
  const gaze = await open('settings/calibration', { mode: 'webcam', webcam: { points: calibrated, lids: { open: 0.01, shut: 0.38 }, selectBy: 'RIGHT', holdMs: 600 } })
  // The drawn person would otherwise do what the guide says next.
  const lookRight = () => gaze.evaluate(() => (window.holding = setInterval(() => (window.goal = { lookX: 1 }), 25)))
  const rest = () => gaze.evaluate(() => {
    clearInterval(window.holding)
    window.goal = {}
  })
  const movement = gaze.locator('.card', { hasText: 'Your movement' })
  await movement.getByText('Middle').waitFor({ timeout: 15000 })
  await gaze.locator('.look-here').waitFor({ state: 'detached', timeout: 10000 })
  await gaze.getByRole('button', { name: 'Left', exact: true }).click()
  await gaze.locator('.guide', { hasText: 'Practice' }).getByText('Look left').waitFor({ timeout: 20000 })
  // Look right instead: quiet while practising (does not press Stop), and Left fails. So the points from before come back.
  await lookRight()
  await gaze.locator('.guide').getByText('Look at the middle').waitFor({ timeout: 10000 })
  await rest()
  // It does not go on with the old middle because nobody was there for a while, or because the camera broke meanwhile.
  await gaze.evaluate(() => (window.isAway = true))
  await gaze.waitForTimeout(3500)
  await gaze.evaluate(() => window.webcam.getTracks()[0].onended({}))
  await gaze.waitForTimeout(6500)
  await gaze.evaluate(() => (window.isAway = false))
  await gaze.getByText('was not recognized').waitFor({ timeout: 10000 })
  // A look that began before the problem screen settled must not answer it.
  await lookRight()
  await gaze.waitForTimeout(1500)
  assert.equal(await gaze.getByText('was not recognized').count(), 1)
  await rest()
  await movement.getByText('Middle').waitFor({ timeout: 5000 })
  await gaze.waitForTimeout(400)
  // Now a fresh look right selects Stop and closes the guide.
  await gaze.getByRole('button', { name: 'Stop' }).focus() // a busy computer may have cut the look before in two
  await lookRight()
  await gaze.locator('.guide').waitFor({ state: 'detached', timeout: 6000 })
  assert.deepEqual(gaze.problems, [])
  await gaze.close()
})

test('a webcam unplugged while starting or failing on the first frame keeps its error and never runs twice', { timeout: 60000 }, async () => {
  // Part 1: unplugged while loadFace() is still loading.
  const page = await chrome.newPage({ viewport: { width: 1366, height: 768 } })
  page.problems = []
  page.on('pageerror', (error) => page.problems.push(error.message))
  await page.route(/\/api\//, (route) => route.abort())
  let releaseModel
  let held = false
  const modelRequested = new Promise((resolve) => {
    page.route(/face_landmarker\.task/, async (route) => {
      if (!held) {
        held = true
        resolve()
        await new Promise((go) => (releaseModel = go))
      }
      await route.continue()
    })
  })
  await page.addInitScript(drawnPerson)
  await page.addInitScript(() => {
    localStorage.voxen = JSON.stringify({ mode: 'webcam' })
    const orig = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices)
    window.tracks = []
    window.activeFrames = 0
    navigator.mediaDevices.getUserMedia = async (...args) => {
      const stream = await orig(...args)
      for (const track of stream.getVideoTracks()) {
        window.tracks.push(track)
      }
      return stream
    }
    const origReq = HTMLVideoElement.prototype.requestVideoFrameCallback
    const origCancel = HTMLVideoElement.prototype.cancelVideoFrameCallback
    HTMLVideoElement.prototype.requestVideoFrameCallback = function (...args) {
      window.activeFrames++
      return origReq.apply(this, args)
    }
    HTMLVideoElement.prototype.cancelVideoFrameCallback = function (...args) {
      window.activeFrames = Math.max(0, window.activeFrames - 1)
      return origCancel.apply(this, args)
    }
  })
  await page.goto(`${app}#/settings/calibration`)
  await modelRequested
  // Unplug the camera while loadFace() is still awaiting the model.
  await page.evaluate(() => {
    const [track] = window.tracks
    track.stop()
    track.onended?.(new Event('ended'))
  })
  await page.getByText('The camera stopped. Check the webcam.').waitFor({ timeout: 3000 })
  // Now let loadFace() resolve. The dead open() must not clear the error or show "Look here".
  releaseModel()
  await page.waitForTimeout(2000)
  assert.equal(await page.getByText('The camera stopped. Check the webcam.').count(), 1)
  assert.equal(await page.locator('.look-here').count(), 0)
  assert.equal(await page.evaluate(() => window.activeFrames), 0)
  assert.deepEqual(page.problems, [])
  await page.close()

  // Part 2: the very first look() fails. The error must stay and "Look here" must not appear.
  const broken = await chrome.newPage({ viewport: { width: 1366, height: 768 } })
  broken.problems = []
  broken.on('pageerror', (error) => broken.problems.push(error.message))
  await broken.route(/\/api\//, (route) => route.abort())
  await broken.addInitScript(drawnPerson)
  await broken.addInitScript(() => {
    localStorage.voxen = JSON.stringify({ mode: 'webcam' })
    const origCreate = document.createElement.bind(document)
    document.createElement = (tag, options) => {
      const element = origCreate(tag, options)
      if (tag === 'video') Object.defineProperty(element, 'videoWidth', { get: () => 0 })
      return element
    }
  })
  await broken.goto(`${app}#/settings/calibration`)
  await broken.getByText('The camera stopped. Check the webcam.').waitFor({ timeout: 10000 })
  await broken.waitForTimeout(500)
  assert.equal(await broken.getByText('The camera stopped. Check the webcam.').count(), 1)
  assert.equal(await broken.locator('.look-here').count(), 0)
  assert.deepEqual(broken.problems, [])
  await broken.close()
})
