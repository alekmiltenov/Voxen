import { useEffect, useState } from 'react'
import { get, health, listen } from '../server.js'
import { createNextWords } from './nextWords.js'
import { spoken } from './spoken.js'
import { split, unique } from './text.js'

// The only source of suggestions. It asks the server, and fills up with its own words.

const PATIENCE_MS = 300 // then it goes on without the server
const STARTERS = ['I', 'I need', 'I want', 'I feel', 'Help', 'Can you', 'Yes', 'No', 'Please', 'Thank you', 'I am', 'I would like']

const inTime = (promise) =>
  Promise.race([promise, new Promise((resolve) => setTimeout(resolve, PATIENCE_MS, []))]).catch(() => [])

let nextWords
const loadNextWords = () =>
  (nextWords ??= import('../../../phrases/common.txt?raw').then(({ default: text }) => createNextWords(text.trim().split(/\r?\n/))))

let socket
let question = { id: 0 } // the newest one. Nobody waits for the answers to older ones, and the server may skip them.
const connect = () => (socket ??= listen('ws/suggest', (answer) => {
  if (answer?.id === question.id) question.resolve(answer.suggestions.map(({ word }) => word))
}))

// Right after the start, so that nobody waits for the first words, and because the server may be away later.
export function prepareSuggestions() {
  loadNextWords()
  connect()
}

const askServer = (about) => new Promise((resolve) => {
  question = { id: question.id + 1, resolve }
  if (!connect().send({ id: question.id, ...about })) resolve([])
})

async function starters(limit) {
  const learned = health.get() ? await inTime(get(`vocab/starters?limit=${limit}`).then((answer) => answer.starters)) : []
  return { list: unique([...learned.map(({ word }) => word), ...STARTERS]).slice(0, limit) }
}

export async function suggest(text, limit) {
  if (!text.trim()) return starters(limit)
  const { words, prefix } = split(text)
  const [smart, basic] = await Promise.all([
    inTime(askServer({ words, prefix, top_k: limit })),
    loadNextWords().then((find) => find({ words, prefix, limit }, spoken.get())).catch(() => []),
  ])
  return { list: unique([...smart, ...basic]).slice(0, limit), isBasic: !smart.length }
}

// What could come next: { list, isBasic }. Without a text these are ways to begin. The list is empty for a moment
// after every change of the text, and then it stays as it is, so that no word changes under somebody's focus.
export function useSuggestions(text, limit) {
  const [answer, setAnswer] = useState({ list: [] })
  useEffect(() => {
    let current = true
    suggest(text, limit).then((next) => current && setAnswer({ ...next, text }))
    return () => (current = false)
  }, [text, limit])
  return answer.text === text ? { ...answer, loading: false } : { list: [], isBasic: answer.isBasic, loading: true }
}
