import { useSyncExternalStore } from 'react'

// A value that many places use. All of them see a change at once.
export function createStore(value) {
  const listeners = new Set()
  return {
    get: () => value,
    set(next) {
      if (Object.is(next, value)) return
      value = next
      listeners.forEach((listener) => listener())
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
}

// The same, kept in the browser. clean() makes a usable value out of whatever was saved, also out of nothing.
export function createSavedStore(key, clean, storage = () => localStorage) {
  let saved
  try {
    saved = JSON.parse(storage().getItem(key))
  } catch {
    // blocked or damaged: start with the defaults
  }
  const store = createStore(clean(saved))
  store.subscribe(() => {
    try {
      storage().setItem(key, JSON.stringify(store.get()))
    } catch {
      // full or blocked: it still works until the page is closed
    }
  })
  return store
}

export const useStore = (store) => useSyncExternalStore(store.subscribe, store.get)
