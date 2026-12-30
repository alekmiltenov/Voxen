import { useEffect, useState } from 'react'
import { get, health, post } from '../../server.js'
import { useStore } from '../../store.js'

// Settings that the server keeps, for example 'head/settings'. They are null while it is away.
export function useServerSettings(path) {
  const server = useStore(health)
  const [values, setValues] = useState(null)
  useEffect(() => {
    if (path && server) get(path).then(setValues).catch(() => setValues(null))
  }, [path, server])

  function save(part) {
    const next = { ...values, ...part }
    setValues(next)
    post(path, next).catch(() => setValues(values))
  }
  return [path && server ? values : null, save]
}
