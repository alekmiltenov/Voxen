// Likely next words without the server: which words followed the last one and the last two, counted in many everyday
// sentences and in those this person spoke.

const lastWords = (words, n) => (n ? words.slice(-n).join(' ').toLowerCase() : '')

// 'i need' → { total: 9, words: Map { 'water' → 4, … } }. All words follow ''.
function count(sentences) {
  const counts = new Map()
  for (const sentence of sentences) {
    const words = sentence.split(' ')
    words.forEach((word, i) => {
      for (let n = 0; n <= Math.min(i, 2); n++) {
        const before = lastWords(words.slice(0, i), n)
        if (!counts.has(before)) counts.set(before, { total: 0, words: new Map() })
        const after = counts.get(before)
        after.total++
        after.words.set(word.toLowerCase(), (after.words.get(word.toLowerCase()) ?? 0) + 1)
      }
    })
  }
  return counts
}

// How each word is written: 'tv' → 'TV'
const spelling = (sentences) => new Map(sentences.flatMap((sentence) => sentence.split(' ')).map((word) => [word.toLowerCase(), word]))

export function createNextWords(phrases) {
  const common = count(phrases)
  const usual = spelling(phrases)
  const allWords = common.get('').total

  // spoken: the sentences of this person. prefix: what is typed of the next word.
  return ({ words, prefix = '', limit }, spoken) => {
    const own = count(spoken)
    // Every step brings what is known closer to these last words: the higher the number, the less a step counts.
    const steps = [[common, 0, 0], [own, 0, allWords], [common, 1, 5], [common, 2, 3], [own, 1, 24], [own, 2, 12]]
    let scores = new Map()
    for (const [counts, n, strength] of steps) {
      const after = words.length >= n && counts.get(lastWords(words, n))
      if (!after) continue
      const known = new Set([...scores.keys(), ...after.words.keys()])
      const score = (word) => ((after.words.get(word) ?? 0) + strength * (scores.get(word) ?? 0)) / (after.total + strength)
      scores = new Map([...known].map((word) => [word, score(word)]))
    }
    const personal = spelling(spoken)
    return [...scores]
      .filter(([word]) => word.startsWith(prefix.toLowerCase()))
      .sort((a, b) => b[1] - a[1])
      .slice(0, limit)
      .map(([word]) => usual.get(word) ?? personal.get(word))
  }
}
