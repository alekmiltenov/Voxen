// The sentence so far is plain text. After a space its last word is complete, otherwise it is still being typed.

const capital = (text) => text.charAt(0).toUpperCase() + text.slice(1)

// 'I need wat' → { words: ['I', 'need'], prefix: 'wat' }
export function split(text) {
  const words = text.split(/\s+/).filter(Boolean)
  const prefix = /\S$/.test(text) ? words.pop() : ''
  return { words, prefix }
}

// Completes the word that is being typed, or adds one.
export const addWord = (text, word) => capital([...split(text).words, word, ''].join(' '))

// Appends one typed key: attaches sentence punctuation to the last word, capitalizes the start of a sentence, and
// keeps 0.5 in one piece.
export function typeKey(text, key) {
  if (key === ' ') return text && !text.endsWith(' ') ? `${text} ` : text
  if (/^[,?!.]$/.test(key)) return `${text.replace(/\s+$/, '')}${key} `
  if (/^[a-z]$/.test(key) && (!text.trim() || /[.?!]\s+$/.test(text))) return text + key.toUpperCase()
  if (/^\d$/.test(key) && /\d\. $/.test(text)) return text.trimEnd() + key
  return text + key
}

export function deleteWord(text) {
  const words = split(`${text} `).words.slice(0, -1)
  return words.length ? `${words.join(' ')} ` : ''
}

// Only words, to learn from: without punctuation, and without the capital letter that only the first word has.
export function toWords(text) {
  const words = text.split(/\s+/).map((word) => word.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '')).filter(Boolean)
  if (/^(A$|\p{Lu}\p{Ll})/u.test(words[0])) words[0] = words[0].toLowerCase()
  return words
}

// Without repetitions, no matter how they are written.
export function unique(texts) {
  const seen = new Set()
  return texts.filter((text) => !seen.has(text.toLowerCase()) && seen.add(text.toLowerCase()))
}
