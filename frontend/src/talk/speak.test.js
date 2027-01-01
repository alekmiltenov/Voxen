import assert from 'node:assert/strict'
import test from 'node:test'

test('a voice of this computer comes before one from the internet, however it writes its language', async () => {
  let words
  globalThis.addEventListener = () => {}
  globalThis.SpeechSynthesisUtterance = function (text) { this.text = text }
  globalThis.speechSynthesis = {
    getVoices: () => [{ name: 'Online', lang: 'en-US', localService: false }, { name: 'Local', lang: 'EN-US', localService: true }],
    speak: (next) => (words = next),
  }
  const { listVoices, speak } = await import('./speak.js')
  speak('I need help')
  assert.deepEqual([words.text, words.voice.name, listVoices()[0].name], ['I need help', 'Local', 'Local'])
})
