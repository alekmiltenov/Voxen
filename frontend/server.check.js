import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import { cp, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { env, platform } from 'node:process'
import { createInterface } from 'node:readline'
import { test } from 'node:test'
import { chromium } from 'playwright-core'

const python = env.PYTHON || 'python'

async function address(server) {
  const lines = createInterface({ input: server.stderr })
  for await (const line of lines) {
    const url = line.match(/Uvicorn running on (http:\/\/127\.0\.0\.1:\d+)/)
    if (url) {
      server.stderr.resume()
      return url[1]
    }
    console.error(line)
  }
  throw new Error('Voxen did not start')
}

test('Speak, Keyboard, the headset and the alarm with a local server', async (t) => {
  const folder = await mkdtemp(join(tmpdir(), 'voxen-'))
  // A copy, so that the check neither reads nor changes the words, settings and calibration of this computer.
  for (const part of ['backend', 'eye_tracking', 'phrases', 'frontend/dist']) await cp(join('..', part), join(folder, part), { recursive: true })
  const children = []
  function start(...args) {
    const child = spawn(python, ['-m', ...args], {
      cwd: folder,
      env: {
        PATH: env.PATH, SystemRoot: env.SystemRoot, TEMP: folder, TMP: folder, HOME: folder,
        PYTHON_DOTENV_DISABLED: '1', HF_HUB_OFFLINE: '1', HF_HOME: folder,
        ACCOUNT_SID: '', AUTH_TOKEN: '', MESSAGING_SERVICE_SID: '', EMERGENCY_PHONE: '',
        GROQ_API_KEY: '', MONGO_URI: '', VOXEN_ALLOW_LAN: '', VOXEN_DB: '',
      },
    })
    children.unshift(child)
    return child
  }
  let chrome
  t.after(async () => {
    for (const child of children) {
      if (!child.pid || child.exitCode !== null || child.signalCode) continue
      const stopped = once(child, 'close')
      // A Windows virtual environment starts another Python process.
      try {
        if (platform === 'win32') execFileSync('taskkill', ['/pid', String(child.pid), '/t', '/f'])
        else child.kill('SIGKILL')
      } catch { /* it ended by itself in this moment */ }
      await stopped
    }
    await chrome?.close()
    await rm(folder, { recursive: true, force: true })
  })

  const server = start('uvicorn', 'backend.main:app', '--host', '127.0.0.1', '--port', '0', '--no-access-log')
  const url = await address(server)
  const ws = url.replace('http:', 'ws:')
  const simulator = start('backend.simulate', '--direction', 'RIGHT', '--url', ws)
  simulator.stderr.on('data', (data) => console.error(String(data)))
  const get = async (path) => (await fetch(url + '/api/' + path)).json()
  chrome = await chromium.launch({ channel: 'chrome', args: ['--mute-audio'] })
  const page = await chrome.newPage()
  page.setDefaultTimeout(15000)
  await page.route('**/*', (route) => route.request().url().startsWith(url + '/') ? route.continue() : route.abort())
  await page.routeWebSocket((socket) => socket.origin !== ws, (socket) => socket.close())
  await page.addInitScript(() => {
    speechSynthesis.getVoices = () => [{ name: 'Test', lang: 'en-US', localService: true }]
    speechSynthesis.speak = ({ text }) => (window.said = text)
    window.SpeechSynthesisUtterance = function (text) { this.text = text }
  })
  const button = (name) => page.getByRole('button', { name, exact: true })
  await page.goto(url + '/#/settings/status')
  await page.getByText('Saved', { exact: true }).waitFor()
  await page.getByText('Basic only', { exact: true }).waitFor({ timeout: 30000 })
  assert.equal((await get('health')).suggestions, 'off')
  await page.goto(url + '/#/keyboard')
  await button('Space').waitFor()
  await page.keyboard.type('zinnia blooms')
  await page.goto(url + '/#/speak')
  const [learned] = await Promise.all([
    page.waitForResponse(url + '/api/vocab/sentence'),
    button('Speak').click(),
  ])
  assert.equal(learned.status(), 200)
  assert.equal(await page.evaluate(() => window.said), 'Zinnia blooms')
  assert.deepEqual((await get('vocab/starters')).starters[0], { word: 'zinnia', count: 1 })
  execFileSync(python, ['-c', `import sqlite3, sys
with sqlite3.connect(sys.argv[1]) as db:
    assert db.execute("SELECT count FROM counts WHERE kind='starter_words' AND word='zinnia'").fetchone() == (1,)`, join(folder, 'data', 'voxen.db')])

  // Only the server remembers the sentence now.
  await page.goto(url + '/#/')
  await page.evaluate(() => { localStorage.clear(); sessionStorage.clear() })
  await Promise.all([
    page.waitForEvent('websocket', (socket) => socket.url() === ws + '/ws/suggest'),
    page.reload(),
  ])
  await button('Speak').click()
  await button('zinnia').waitFor()
  await button('Keyboard').click()
  await button('Space').waitFor()
  await page.keyboard.type('bloo')
  await button('blooms').waitFor()

  await page.goto(url + '/#/')
  for (const mode of ['head', 'eyeCamera']) {
    await page.evaluate((mode) => {
      localStorage.voxen = JSON.stringify({ mode, [mode]: { selectBy: 'LEFT' } })
    }, mode)
    await page.reload()
    await page.locator('[data-here]').filter({ hasText: 'Phrases' }).waitFor()
  }

  await page.goto(url + '/#/settings/status')
  await page.getByText('Saved', { exact: true }).waitFor()
  assert.deepEqual(await get('health'), {
    store: 'sqlite', suggestions: 'off', gaze: 'ready', camera: true, head: true, sms: false, chat: false,
  })
  assert.deepEqual(await page.locator('.status-state').allTextContents(),
    ['Connected', 'Saved', 'Basic only', 'Connected', 'Connected', 'Off', 'Off'])

  await page.goto(url + '/#/')
  await button('Emergency').click()
  await page.getByText('SMS was NOT sent').waitFor()
  await page.getByText('no EMERGENCY_PHONE is set in .env').waitFor()
})
