import { health, post } from '../server.js'
import { createSavedStore } from '../store.js'
import { toWords } from './text.js'

// The sentences this person spoke. The built-in suggestions learn from them, and the server too: what it could not
// get yet is kept until it is back.

const KEEP = 300
const texts = (saved) => (Array.isArray(saved) ? saved.filter((text) => typeof text === 'string') : [])

export const spoken = createSavedStore('voxen-spoken', texts)
const unsent = createSavedStore('voxen-unsent', texts)

export function learn(text) {
  const sentence = toWords(text).join(' ')
  // Said again because nobody heard it, not a habit.
  if (!sentence || sentence === spoken.get().at(-1)) return
  for (const store of [spoken, unsent]) store.set([...store.get(), sentence].slice(-KEEP))
  send()
}

let sending = false
async function send() {
  if (sending) return
  sending = true
  while (health.get() && unsent.get().length) {
    const [sentence] = unsent.get()
    try {
      await post('vocab/sentence', { words: sentence.split(' ') })
    } catch (error) {
      if (!(error.status < 500)) break // the server cannot do it now
      // It does not want this sentence, and never will.
    }
    unsent.set(unsent.get().filter((text, i) => i || text !== sentence))
  }
  sending = false
}
health.subscribe(send)
