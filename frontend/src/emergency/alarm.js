import { isMeantFor, isSelecting, SETTLED_MS } from '../input/input.js'
import { get, post } from '../server.js'
import { createSavedStore } from '../store.js'

// The alarm, from the choice of Emergency until somebody closes it. null: there is none.
//   id           which alarm this is, so a copied tab can tell it belongs to another tab
//   step         'countdown', then 'sending', then 'done'
//   left         seconds until the SMS is requested
//   text, why    what is known about the SMS
//   isSent       otherwise it can be tried again
//   isLoud       siren and voice are on

const SECONDS = 5
const LONGEST_SELECTION_MS = 5000 // the settings allow no more
const LOCK_WAIT_MS = 900 // shorter than SETTLED_MS so a copied tab can never press anything
const NOT_SENT = 'SMS was NOT sent'
const NOBODY_KNOWS = 'Nobody knows whether the SMS went out'

const newId = () => `${Date.now()}-${Math.random().toString(36).slice(2)}`

// After a reload nothing starts by itself, and only what is certain is said. If it was not a reload, this tab may be a
// copy, and the first tab may have sent the SMS since.
function restore(saved, isReload) {
  if (!saved || typeof saved !== 'object') return null
  const id = typeof saved.id === 'string' && saved.id ? { id: saved.id } : {}
  const unknown = { ...id, step: 'done', text: NOBODY_KNOWS, why: 'This page was opened again before the answer came.' }
  if (saved.step === 'countdown' && isReload) return { ...id, step: 'done', text: NOT_SENT, why: 'This page was reloaded before the time was up.' }
  if (saved.step === 'countdown' || saved.step === 'sending') return unknown
  if (saved.step !== 'done' || typeof saved.text !== 'string' || !saved.text) return null
  if (saved.why !== undefined && typeof saved.why !== 'string') return null
  if (!isReload && saved.isSent !== true) return unknown
  return { ...id, step: 'done', text: saved.text, ...(saved.why && { why: saved.why }), ...(saved.isSent === true && { isSent: true }), isLoud: false }
}

export function createAlarm({ requestSms, isSelecting, isMeantFor, isReload }) {
  const alarm = createSavedStore('voxen-alarm', (saved) => restore(saved, isReload), () => sessionStorage)
  if (alarm.get()) alarm.set({ ...alarm.get() }) // saved, so the next reload says the same
  let nextStep
  let shownAt = alarm.get() ? performance.now() : undefined
  let isOwned = !alarm.get()?.id

  // The tab that shows an alarm holds a lock with its id until the page is gone. If another tab still has the lock of a
  // restored alarm, this tab is a copy, and the alarm is not its own.
  async function claim(id, ms) {
    const wait = new AbortController()
    if (ms) setTimeout(() => wait.abort(), ms)
    try {
      await navigator.locks.request(`voxen-alarm-${id}`, { signal: wait.signal }, () => {
        isOwned = true
        return new Promise(() => {})
      })
    } catch ({ name }) {
      isOwned = true // without locks in this browser nobody can know
      if (name !== 'AbortError') return
      shownAt = undefined
      alarm.set(null)
    }
  }
  if (!isOwned) claim(alarm.get().id, LOCK_WAIT_MS)

  function show(state) {
    shownAt = performance.now()
    alarm.set(state)
  }
  const press = (act) => () => isOwned && (shownAt === undefined || isMeantFor(shownAt)) && act()

  function count(left, ms = 1000) {
    alarm.set({ ...alarm.get(), left })
    const before = Date.now()
    nextStep = setTimeout(() => {
      // While the computer was asleep nobody could cancel.
      if (Date.now() - before > SECONDS * 1000) count(SECONDS)
      else if (left > 1) count(left - 1)
      else finish(0)
    }, ms)
  }

  // Holding a direction takes its time. Whoever began to select Cancel within the five seconds may finish.
  function finish(waited) {
    if (isSelecting() && waited < LONGEST_SELECTION_MS) nextStep = setTimeout(finish, 100, waited + 100)
    else send()
  }

  async function send() {
    const { id, isLoud } = alarm.get()
    show({ ...(id && { id }), step: 'sending', isLoud })
    const answer = await requestSms()
    show({ ...alarm.get(), step: 'done', ...answer })
  }

  return {
    ...alarm,
    start: press(() => {
      if (alarm.get()) return
      const id = newId()
      show({ id, step: 'countdown', left: SECONDS, isLoud: true })
      claim(id)
      count(SECONDS, SETTLED_MS + 1000) // the five seconds begin when Cancel works
    }),
    // Not while it is sending: nobody may miss that it failed.
    close: press(() => {
      if (alarm.get().step === 'sending') return
      clearTimeout(nextStep)
      show(null)
    }),
    tryAgain: press(() => alarm.get().step === 'done' && send()),
    toggleSiren: press(() => show({ ...alarm.get(), isLoud: !alarm.get().isLoud })),
  }
}

// Only a clear answer counts. If it gets lost on the way, the SMS may be on its way too.
export async function requestSms() {
  let isAsked = false
  try {
    const { demo } = await get('health') // without a server it is certain that nothing goes out
    if (demo) throw new Error('This demo has no server.')
    isAsked = true
    const { message } = await post('emergency')
    if (!message) throw new Error('The Voxen server did not say what happened.')
    return { isSent: true, text: message }
  } catch ({ status, message }) {
    if (!isAsked || status === 502 || status < 500) return { text: NOT_SENT, why: message }
    return { text: NOBODY_KNOWS, why: status === 504 ? 'Twilio did not answer.' : message }
  }
}

const isReload = performance.getEntriesByType('navigation')[0]?.type === 'reload'

export const alarm = createAlarm({ requestSms, isSelecting, isMeantFor, isReload })
