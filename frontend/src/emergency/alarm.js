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

// After a reload nothing starts by itself, and only what is certain is said.
function restore(saved) {
  if (!saved || typeof saved !== 'object') return null
  const id = typeof saved.id === 'string' && saved.id ? { id: saved.id } : {}
  if (saved.step === 'countdown') return { ...id, step: 'done', text: NOT_SENT, why: 'This page was reloaded before the time was up.' }
  if (saved.step === 'sending') return { ...id, step: 'done', text: NOBODY_KNOWS, why: 'This page was reloaded before the answer came.' }
  if (saved.step !== 'done' || typeof saved.text !== 'string' || !saved.text) return null
  if (saved.why !== undefined && typeof saved.why !== 'string') return null
  return { ...id, step: 'done', text: saved.text, ...(saved.why && { why: saved.why }), ...(saved.isSent === true && { isSent: true }), isLoud: false }
}

export function createAlarm({ requestSms, isSelecting, isMeantFor }) {
  const alarm = createSavedStore('voxen-alarm', restore, () => sessionStorage)
  let nextStep
  let shownAt = alarm.get() ? performance.now() : undefined
  let isOwned = !alarm.get()?.id || !globalThis.navigator?.locks

  // The tab that shows an alarm holds a Web Lock with its id until the page is gone.
  // A restored tab waits briefly for it; if another tab still holds it, this tab is a copy.
  function claim(id, timeout) {
    const locks = globalThis.navigator?.locks
    if (!id || !locks) return
    const controller = timeout ? new AbortController() : null
    const timer = controller && setTimeout(() => controller.abort(), timeout)
    locks.request(`voxen-alarm-${id}`, controller ? { signal: controller.signal } : {}, () => {
      clearTimeout(timer)
      isOwned = true
      return new Promise(() => {})
    }).catch(() => {
      clearTimeout(timer)
      if (alarm.get()?.id === id) {
        isOwned = true
        shownAt = undefined
        alarm.set(null)
      }
    })
  }
  if (alarm.get()?.id) claim(alarm.get().id, LOCK_WAIT_MS)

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

export const alarm = createAlarm({ requestSms, isSelecting, isMeantFor })
