import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createNextWords } from './nextWords.js'
import { addWord, deleteWord, split, toWords, typeKey, unique } from './text.js'

const phrases = readFileSync(new URL('../../../phrases/common.txt', import.meta.url), 'utf8').trim().split(/\r?\n/)
const nextWords = createNextWords(phrases)
const after = (text, spoken = [], limit = 8) => nextWords({ ...split(text), limit }, spoken)

test('there is always something to choose, and nothing twice', () => {
  for (const text of ['', 'I ', 'I need ', 'please ', 'xyzzy ', 'I need xyzzy ']) {
    const words = after(text)
    assert.equal(words.length, 8, text)
    assert.equal(unique(words).length, 8, text)
  }
})

test('knows what people often say', () => {
  assert.ok(after('Can ').includes('you'))
  assert.ok(after('I need ').includes('to'))
  assert.ok(after('I want to ').includes('go'))
  assert.ok(after('Turn on the ').includes('TV'), 'as it is written, not in lower case')
})

test('typed letters complete a word', () => {
  assert.equal(after('I need wat')[0], 'water')
  assert.ok(after('my gla').includes('glasses'), 'also a rare one')
  assert.ok(after('I WAN').includes('want'))
  assert.deepEqual(after('xyzzy'), [])
})

test('what this person says comes to the front', () => {
  const spoken = ['I need my blue scarf', 'I need my blue scarf', 'please call Zornitsa']
  assert.ok(!after('I need my ').includes('blue'))
  assert.ok(after('I need my ', spoken).includes('blue'))
  assert.equal(after('my blue ', spoken)[0], 'scarf')
  assert.ok(after('Zor', spoken).includes('Zornitsa'), 'also a word that nobody else knows')
})

test('the sentence so far', () => {
  assert.deepEqual(split('I need wat'), { words: ['I', 'need'], prefix: 'wat' })
  assert.deepEqual(split('I need '), { words: ['I', 'need'], prefix: '' })
  assert.deepEqual(split(''), { words: [], prefix: '' })
  assert.equal(addWord('', 'can you'), 'Can you ')
  assert.equal(addWord('I need ', 'water'), 'I need water ')
  assert.equal(addWord('I need wat', 'water'), 'I need water ')
  assert.equal(deleteWord('I need water '), 'I need ')
  assert.equal(deleteWord('I need wat'), 'I need ')
  assert.equal(deleteWord('I '), '')
  assert.equal(deleteWord(''), '')
})

test('learns words without punctuation and without the first capital letter', () => {
  assert.deepEqual(toWords('Hello, how are you?'), ['hello', 'how', 'are', 'you'])
  assert.deepEqual(toWords("I don't know - TV or book"), ['I', "don't", 'know', 'TV', 'or', 'book'])
  assert.deepEqual(toWords('TV on.'), ['TV', 'on'])
  assert.deepEqual(toWords(' ... '), [])
})

test('typing keys capitalizes sentences and attaches punctuation cleanly', () => {
  assert.equal(typeKey('', 'h'), 'H')
  assert.equal(typeKey('H', 'i'), 'Hi')
  assert.equal(typeKey('I need water ', '?'), 'I need water? ')
  assert.equal(typeKey('I need water? ', 'y'), 'I need water? Y')
  assert.equal(typeKey('I ', ' '), 'I ')
  assert.equal(typeKey('', ' '), '')
  assert.equal(typeKey('don', "'"), "don'")
  assert.equal([...'0.5 mg'].reduce(typeKey, ''), '0.5 mg')
  assert.equal(typeKey('I am 5. ', 'y'), 'I am 5. Y')
})
