import { useEffect, useState } from 'react'
import { measure, steps, unclear } from '../../input/calibration.js'
import { cameraError, centering, guide, live } from '../../input/webcam.js'
import { useGridNav } from '../../navigation/useGridNav.js'
import { change, settings, useSettings } from '../../settings.js'
import { useStore } from '../../store.js'
import { speak } from '../../talk/speak.js'
import { Rows } from '../../components/Tile.jsx'

const arrows = { LEFT: '←', RIGHT: '→', UP: '↑', DOWN: '↓', CENTER: '●' }
const close = () => guide.set(null)

function save(points) {
  const { mode, [mode]: values } = settings.get()
  change({ [mode]: { ...values, points, trained: true, middle: 0.05, shift: 0 } })
}

export function Guide({ start }) {
  const { mode, previousMode, [mode]: values } = useSettings()
  const error = useStore(cameraError)
  const [waiting, setWaiting] = useState(!live.get())
  const [points, setPoints] = useState(values.points)
  const [queue, setQueue] = useState(start === 'practice' ? steps.slice(1) : start === 'all' ? steps : [start])
  const [practice, setPractice] = useState(start === 'practice')
  const [failed, setFailed] = useState('')
  const [count, setCount] = useState(0)
  const [matched, setMatched] = useState(false)
  const key = queue[0]
  const blinking = mode === 'blink'
  const action = mode === 'webcamHead' ? 'Turn your head' : 'Look'
  const instruction = blinking ? 'Blink slowly three times' : key && `${action} ${key === 'CENTER' ? 'straight ahead' : key.toLowerCase()}`
  const message = error || failed || (waiting ? 'Face the camera' : !key ? 'Practice complete' : instruction)
  const retry = () => {
    setFailed('')
    setCount(0)
    if (practice && settings.get()[mode].trained) {
      setQueue([key])
      setPractice(false)
    }
  }
  const useSwitch = () => {
    close()
    const old = previousMode || mode
    change({ mode: 'switch', previousMode: old === 'switch' ? '' : old })
  }
  const rows = [[
    { id: 'close', label: key ? 'Stop' : 'Done', run: close },
    failed && { id: 'retry', label: 'Try again', run: retry },
    failed && { id: 'switch', label: 'One switch', run: useSwitch },
  ].filter(Boolean)]
  const nav = useGridNav(rows, { onBack: close })

  useEffect(() => {
    centering.set(false)
    speak(message, () => {})
    if (!key || failed || error) {
      const timer = setTimeout(close, key ? 15000 : 1800)
      return () => clearTimeout(timer)
    }
    if (waiting) {
      const ready = () => live.get() && setWaiting(false)
      const unsubscribe = live.subscribe(ready)
      const timer = setTimeout(close, 15000)
      return () => {
        unsubscribe()
        clearTimeout(timer)
      }
    }
    const samples = []
    let hits = 0
    let since
    const begin = performance.now()
    const unsubscribe = live.subscribe(() => {
      const point = live.get()
      const now = performance.now()
      if (blinking) {
        if (point?.pressed) {
          setCount(++hits)
          if (hits === 3) setQueue([])
        }
      } else if (practice) {
        if (point?.direction !== key) since = undefined
        else since ??= now
        if (now - since >= 250) {
          clearTimeout(timer)
          setMatched(true)
        }
      } else if (now - begin >= 1200 && now - begin <= 3200) samples.push(point)
    })
    const timer = setTimeout(() => {
      if (practice || blinking) return setFailed(blinking ? 'Try closing both eyes for half a second.' : `Could not recognise ${key.toLowerCase()}.`)
      const point = measure(samples)
      if (!point || !live.get()) return setFailed('Too few clear frames. Face the camera and try again.')
      const next = { ...points, [key]: point }
      setPoints(next)
      if (queue.length > 1) return setQueue(queue.slice(1))
      const missing = unclear(next)
      if (missing.length) {
        setQueue([missing[0]])
        return setFailed(`Cannot tell ${missing[0].toLowerCase()} apart. Repeat that step.`)
      }
      save(next)
      setPractice(true)
      setQueue(steps.includes(start) && start !== 'CENTER' ? [start] : steps.slice(1))
    }, blinking ? 20000 : practice ? 8000 : 3200)
    return () => {
      clearTimeout(timer)
      unsubscribe()
    }
  }, [blinking, error, failed, key, message, points, practice, queue, start, waiting])

  useEffect(() => {
    if (!matched) return
    const timer = setTimeout(() => {
      setMatched(false)
      setQueue((rest) => rest.slice(1))
    }, 850)
    return () => clearTimeout(timer)
  }, [matched])

  return (
    <div className="large-text guide" role="dialog" aria-modal="true" data-direct>
      <p>{blinking ? `${count} of 3` : practice ? 'Practice' : 'Calibration'}</p>
      <div className="guide-field">
        <h2 role="status">{message}</h2>
        {!waiting && !failed && !error && key && <strong data-point={practice || blinking ? 'CENTER' : key}>
          {matched ? '✓' : blinking ? count : practice ? arrows[key] : '●'}
        </strong>}
      </div>
      <Rows rows={rows} nav={nav} />
    </div>
  )
}
