import { createSavedStore, useStore } from '../store.js'

// Everyday whole sentences, most urgent first. Stored on this device and editable in Settings.
export const DEFAULT_PHRASES = [
  'I cannot breathe well',
  'Please come here',
  'I am not comfortable',
  'Please turn me',
  'I need the toilet',
  'I am cold',
  'I am too warm',
  'I am tired',
  'Hello',
  'Yes',
  'No',
  'Thank you',
]

export function cleanPhrases(saved) {
  if (!Array.isArray(saved)) return DEFAULT_PHRASES
  return saved.filter((text) => typeof text === 'string').map((text) => text.trim()).filter(Boolean)
}

// Accepts either a JSON array of strings or plain text with one phrase per line.
export function parsePhrases(text) {
  try {
    const data = JSON.parse(text)
    if (Array.isArray(data)) return cleanPhrases(data)
  } catch {
    // plain text fallback
  }
  return text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean)
}

export const phrases = createSavedStore('voxen-phrases', cleanPhrases)
export const usePhrases = () => useStore(phrases)
