import { useEffect, useState } from 'react'
import { get, health, post } from '../../server.js'
import { useStore } from '../../store.js'

// Settings that the server keeps, for example 'head/settings': [values, save, problem]. The values are null while it is
// away, and problem says why something could not be saved.
export function useServerSettings(path) {
  const server = useStore(health)
  const [values, setValues] = useState(null)
  const [problem, setProblem] = useState('')
  useEffect(() => {
    if (path && server) get(path).then((now) => (setValues(now), setProblem(''))).catch(() => setValues(null))
  }, [path, server])

  async function save(part) {
    const next = { ...values, ...part }
    setValues(next)
    setProblem('')
    try {
      await post(path, next)
    } catch (error) {
      setProblem(error.message)
      get(path).then(setValues).catch(() => setValues(null)) // it may use them although it could not save them
    }
  }
  return [path && server ? values : null, save, problem]
}
