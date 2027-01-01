import { Eraser, Undo2 } from 'lucide-react'
import { useState } from 'react'
import { message } from '../talk/message.js'

// The tile that empties the message, and brings it back as long as nothing new was written.
export function useClear(text) {
  const [cleared, setCleared] = useState('')
  const isEmpty = !text.trim()
  if (!isEmpty && cleared) setCleared('')
  if (isEmpty && cleared) return { id: 'clear', label: 'Undo', icon: Undo2, run: () => message.set(cleared) }
  return { id: 'clear', label: 'Clear', icon: Eraser, disabled: isEmpty, run: () => (setCleared(text), message.set('')) }
}
