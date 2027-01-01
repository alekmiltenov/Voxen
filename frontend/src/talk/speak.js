import { settings } from '../settings.js'
import { createStore } from '../store.js'

// The voice of the app. What cannot be said aloud goes to this store as { text, why }, and is shown large.
export const unsaid = createStore(null)

// Chrome stays silent until the first click or key on the page, and who controls it with the eyes does neither.
export const needsClick = createStore(false)

const VOICES_MS = 2000 // some browsers load their voices late
const voiceOf = globalThis.speechSynthesis
let sentence // the one being spoken
let waiting // the one that waits for the voices

if (voiceOf) {
  const attempt = new SpeechSynthesisUtterance('')
  attempt.onerror = ({ error }) => needsClick.set(error === 'not-allowed')
  voiceOf.speak(attempt)
  for (const event of ['pointerup', 'keyup']) addEventListener(event, () => needsClick.set(false))
}

export const voiceId = (voice) => voice.voiceURI || voice.name
const isEnglish = ({ lang }) => !!lang?.toLowerCase().startsWith('en')

// English first, offline voices before online ones, then by name.
export function sortVoices(voices) {
  const seen = new Set()
  const rank = (voice) => (isEnglish(voice) ? 0 : 2) + (voice.localService ? 0 : 1)
  return voices
    .filter((voice) => {
      const id = voiceId(voice)
      return id && !seen.has(id) && seen.add(id)
    })
    .sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name))
}

function findVoices() {
  const voices = voiceOf?.getVoices() ?? []
  // The voices from the internet need it.
  return globalThis.navigator?.onLine === false ? voices.filter((voice) => voice.localService) : voices
}

export const listVoices = () => sortVoices(findVoices())

export function subscribeVoices(listener) {
  voiceOf?.addEventListener('voiceschanged', listener)
  addEventListener('online', listener)
  addEventListener('offline', listener)
  return () => {
    voiceOf?.removeEventListener('voiceschanged', listener)
    removeEventListener('online', listener)
    removeEventListener('offline', listener)
  }
}

function utterance(text, voices) {
  const { voice, rate, pitch } = settings.get()
  const english = voices.filter(isEnglish)
  const chosen = voices.find((option) => voiceId(option) === voice) ?? english.find(({ localService }) => localService) ?? english[0] ?? sortVoices(voices)[0]
  return Object.assign(new SpeechSynthesisUtterance(text), { voice: chosen, lang: chosen.lang, rate, pitch })
}

function utter(words) {
  if (voiceOf.speaking || voiceOf.pending) voiceOf.cancel()
  voiceOf.speak(words)
}

function say(text, voices, onSilent) {
  if (!voices.length) return onSilent('This browser has no voice')
  const words = (sentence = utterance(text, voices))
  const end = () => words === sentence && (sentence = null)
  words.onend = end
  words.onerror = ({ error }) => {
    end()
    if (error === 'canceled' || error === 'interrupted') return
    const local = voices.filter((voice) => voice.localService)
    if (local.length && !words.voice.localService) return say(text, local, onSilent)
    onSilent(error === 'not-allowed' ? 'The browser stays silent until the first click or key' : 'The voice did not work')
  }
  utter(words) // last, because Chrome can refuse before this returns
}

// onSilent(why) is called if nobody can hear it. Usually the sentence is then shown large.
export function speak(text, onSilent = (why) => unsaid.set({ text, why })) {
  const voices = findVoices()
  waiting = null
  if (voices.length || !voiceOf) return say(text, voices, onSilent)
  const ready = () => waiting === ready && ((waiting = null), say(text, findVoices(), onSilent))
  waiting = ready
  voiceOf.addEventListener('voiceschanged', ready, { once: true })
  setTimeout(ready, VOICES_MS)
}

// Stops the sentence, also one that still waits for the voices.
export function hush() {
  sentence = waiting = null
  voiceOf?.cancel()
}

// For the spoken focus. It never interrupts a sentence.
export function sayLabel(text) {
  const voices = findVoices()
  if (text && !sentence && voices.length) utter(utterance(text, voices))
}
