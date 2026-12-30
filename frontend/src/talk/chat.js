import { post } from '../server.js'
import { createSavedStore } from '../store.js'

// The conversation with the AI.
//   messages   [{ role: 'user' or 'assistant', text }]
//   replies    what the person could say next
//   isWaiting  for the answer
//   isUnread   the answer was not read aloud yet
//   error      why there is no answer

const SOONEST_MS = 1000 // so that the second press of a hand that shakes does not choose a reply that has just come
export const nothing = { messages: [], replies: ['Hello', 'How are you?', 'Tell me a joke', 'Ask me a question'] }

function restore(saved) {
  if (!saved) return nothing
  return saved.isWaiting ? { messages: saved.messages, error: 'This page was reloaded before the answer came.' } : saved
}
export const chat = createSavedStore('voxen-chat', restore, () => sessionStorage)

async function ask(messages) {
  chat.set({ messages, isWaiting: true })
  const pause = new Promise((resolve) => setTimeout(resolve, SOONEST_MS))
  let news
  try {
    const { reply, suggestions } = await post('chat', { messages })
    news = { messages: [...messages, { role: 'assistant', text: reply }], replies: suggestions, isUnread: true }
  } catch ({ message }) {
    news = { messages, error: message }
  }
  await pause
  if (chat.get().messages === messages) chat.set(news) // otherwise the person has already written more
}

export const send = (text) => ask([...chat.get().messages, { role: 'user', text }])
export const tryAgain = () => ask(chat.get().messages)
