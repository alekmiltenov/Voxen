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

let nextWords = Promise.reject(new Error('prepareSuggestions() was not called'))
nextWords.catch(() => {})
let socket
let lastId = 0
const questions = new Map()

// Once, right after the start: the first question should not have to wait, and the server may be away by then.
export function prepareSuggestions() {
  nextWords = import('../../../phrases/common.txt?raw').then(({ default: text }) => createNextWords(text.trim().split(/\r?\n/)))
  socket = listen('ws/suggest', (answer) => {
    if (!answer) return questions.clear()
    questions.get(answer.id)?.(answer.suggestions.map(({ word }) => word))
    questions.delete(answer.id)
  })
}

const askServer = (question) => new Promise((resolve) => {
  const id = ++lastId
  questions.set(id, resolve)
  if (!socket.send({ id, ...question })) resolve([])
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
    nextWords.then((find) => find({ words, prefix, limit }, spoken.get())).catch(() => []),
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
  return answer.text === text ? answer : { list: [], isBasic: answer.isBasic }
}
