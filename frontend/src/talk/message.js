import { createSavedStore } from '../store.js'

// The sentence so far. All screens share it, so nothing is lost on the way from one to the other.
export const message = createSavedStore('voxen-message', (saved) => (typeof saved === 'string' ? saved : ''), () => sessionStorage)
