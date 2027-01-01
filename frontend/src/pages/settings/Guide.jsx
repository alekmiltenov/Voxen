import { TriangleAlert } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Rows } from '../../components/Tile.jsx'
import { alarm } from '../../emergency/alarm.js'
import { isCalibrated, isClear, measure, names, steps } from '../../input/calibration.js'
import { eyeNote } from '../../input/eyeCamera.js'
import { isMeantFor } from '../../input/input.js'
import { modes } from '../../input/sources.js'
import { cameraError, centerAgain, centering, guide, live, quiet } from '../../input/webcam.js'
import { useGridNav } from '../../navigation/useGridNav.js'
import { connect } from '../../server.js'
import { goBack, keep, settings, tryOut, useSettings } from '../../settings.js'
import { useStore } from '../../store.js'
import { speak } from '../../talk/speak.js'

// The guided calibration. It runs on time and speaks, because the person cannot control anything yet, and cannot read
// while looking to the side. guide in webcam.js opens it with 'all', 'practice', or the only step to do.

const texts = {
  webcam: { CENTER: 'Look at the middle', LEFT: 'Look left', RIGHT: 'Look right', UP: 'Look up', DOWN: 'Look down', BLINK: 'Close your eyes' },
  webcamHead: { CENTER: 'Face the screen', LEFT: 'Turn your head left', RIGHT: 'Turn your head right', UP: 'Lift your head', DOWN: 'Lower your head', BLINK: 'Close your eyes' },
  blink: { CENTER: 'Keep your eyes open', BLINK: 'Close your eyes' },
}
const arrows = { CENTER: '●', LEFT: '←', RIGHT: '→', UP: '↑', DOWN: '↓' }

const FACE_MS = 15000
const GET_THERE_MS = 2500
const RECORD_MS = 1500
const TRY_MS = 8000
const HIT_MS = 250
const BLINKS = 3
const BLINKS_MS = 25000
const RETRY_MS = 15000

const close = () => guide.set(null)

// wait() ends when look(point, time) answers something, or after ms. Only one at a time: after stop() it never ends,
// and neither does what comes after it.
function createWait() {
  let stop = () => {}
  let finish
  const wait = (ms, look = () => {}) =>
    new Promise((resolve) => {
      finish = (answer) => {
        stop()
        resolve(answer)
      }
      const unsubscribe = live.subscribe(() => {
        const answer = look(live.get(), performance.now())
        if (answer) finish(answer)
      })
      const timer = setTimeout(finish, ms)
      stop = () => {
        unsubscribe()
        clearTimeout(timer)
      }
    })
  return Object.assign(wait, { finish: (answer) => finish(answer), stop: () => stop() })
}

// Records how every step looks for this person, saves that, and lets them try each one. Returns whether all of it was
// recognized.
async function run(start, show, wait) {
  const { mode, [mode]: before } = settings.get()
  const save = (part) => keep({ [mode]: { ...settings.get()[mode], ...part } })
  const text = texts[mode]
  const needsBlink = mode === 'blink' || before.selectBy === 'BLINK' || start === 'BLINK'
  const all = [...(before.points ? steps.slice(1) : []), ...(needsBlink ? ['BLINK'] : [])]
  const chosen = all.includes(start) ? [start] : all
  const points = { ...before.points }
  let { shut } = before.lids
  let toRecord = start === 'practice' ? [] : ['CENTER', ...chosen]
  const toTry = before.points ? ['CENTER', ...chosen] : chosen

  // This and practise() return what went wrong. The next round then starts there.
  async function record() {
    for (const [i, step] of toRecord.entries()) {
      show({ title: `Calibration · ${i + 1} of ${toRecord.length}`, message: text[step], mark: '●', at: step })
      const samples = []
      const from = performance.now() + GET_THERE_MS
      await wait(GET_THERE_MS + RECORD_MS, (point, time) => {
        if (point && time > from) samples.push(point)
      })
      const point = measure(samples)
      if (!point) return 'The camera did not see your face.'
      if (step === 'BLINK') {
        shut = point.shut
        show({ title: 'Calibration', message: 'Open your eyes' })
        await wait(GET_THERE_MS)
      } else if (step === 'CENTER') points.CENTER = point
      else points[step] = { ...point, x: point.x - points.CENTER.x, y: point.y - points.CENTER.y }
    }
    if (!toRecord.length) return

    // Looking down lowers the lids, and that is still open.
    const open = Math.max(...Object.values(points).map((point) => point.open))
    const lids = { open, shut: needsBlink ? shut : Math.max(0.75, open + 0.3) }
    const failed = [...toRecord, ...(needsBlink ? ['BLINK'] : [])].filter((step) => !isClear(step, points, lids))
    if (failed.length) return again(failed)
    save(before.points ? { points, lids } : { lids })
    toRecord = []
  }

  async function practise() {
    while (toTry.length) {
      const [step] = toTry
      const goal = { title: 'Practice', message: step === 'BLINK' ? 'Blink slowly, three times' : text[step] }
      let blinks = 0
      let since
      const mark = (sign) => show({ ...goal, mark: sign })
      mark(arrows[step] ?? blinks)
      const isHit =
        step === 'BLINK'
          ? await wait(BLINKS_MS, (point) => {
              if (point?.pressed) mark(++blinks)
              return blinks === BLINKS
            })
          : await wait(TRY_MS, (point, time) => {
              since = point?.direction === step ? (since ?? time) : undefined
              return time - since >= HIT_MS
            })
      if (!isHit) return again([step])
      mark('✓')
      await wait(850)
      toTry.shift()
    }
  }

  function again(failed) {
    toRecord = [...new Set(['CENTER', ...failed])]
    return `“${names[failed[0]]}” was not recognized.`
  }

  async function seesFace() {
    if (live.get()) return true
    show({ title: 'Webcam', message: 'Face the camera' })
    return wait(FACE_MS, (point) => point)
  }

  if (!(await seesFace())) return false
  const canControl = !before.points || isCalibrated(before.points)
  for (;;) {
    const problem = (await record()) ?? (await practise())
    if (!problem) break
    if (canControl) {
      if (settings.get()[mode] !== before) keep({ [mode]: before })
      if (before.points) {
        // The middle from before may be somewhere else by now.
        if (!(await seesFace())) return false
        show({ title: 'Calibration', message: text.CENTER, mark: '●', at: 'CENTER' })
        await wait(GET_THERE_MS)
        centerAgain()
        if (centering.get() && !(await wait(FACE_MS, (point) => point && !centering.get()))) return false
      }
      quiet(false)
    }
    show({ title: 'Calibration', message: problem, isProblem: true, problemAt: performance.now() })
    const retry = await wait(RETRY_MS)
    quiet(true)
    if (!retry) return false // nobody chose "Try again"
  }
  if (start === 'BLINK') save({ selectBy: 'BLINK' })
  show({ title: 'Practice', message: 'Everything was recognized' })
  await wait(1800)
  return true
}

// The socket owns the trial. Closing it restores the previous calibration, even on a reload.
function headset(start, show, wait) {
  const sequence = [...steps, 'CLOSED']
  let socket
  let trial = false
  let finish
  function stop() {
    socket.onclose = socket.onmessage = socket.onopen = null
    socket.close()
  }
  function begin() {
    quiet(true)
    let index = 0
    socket = connect('ws/calibration')
    function next() {
      const step = sequence[index % sequence.length]
      const title = index < sequence.length ? `Calibration · ${index + 1} of 6` : 'Practice'
      show({ title, message: texts.webcam[step] ?? 'Close your eyes', mark: arrows[step] ?? '●', at: step })
      socket.send(JSON.stringify(step))
    }
    async function fail(message) {
      wait.stop()
      stop()
      if (trial) {
        goBack()
        return eyeNote.set(message)
      }
      quiet(false)
      show({ title: 'Eye camera', message, isProblem: true, problemAt: performance.now() })
      if (await wait(RETRY_MS)) begin()
      else close()
    }
    socket.onopen = () => start === 'remove' ? socket.send('"remove"') : next()
    socket.onclose = () => fail('The connection to the Voxen server ended. Try again.')
    socket.onmessage = async (event) => {
      const answer = JSON.parse(event.data)
      if (answer.detail) return fail(answer.detail)
      if (answer.kept) {
        stop()
        if (trial) finish()
        else close()
        eyeNote.set(start === 'remove' ? 'Calibration removed.' : 'Calibration saved.')
      } else if (answer.trial) {
        if (start === 'remove' && settings.get().mode !== 'eyeCamera') {
          socket.send('"keep"')
          return
        }
        trial = true
        tryOut({ mode: 'eyeCamera' }, stop, (done) => {
          if (finish) return
          finish = done
          if (socket.readyState === WebSocket.OPEN) socket.send('"keep"')
        })
        close()
      } else {
        index++
        if (index >= sequence.length) {
          show({ title: 'Practice', message: index === sequence.length ? 'Open your eyes' : 'Recognized', mark: '✓' })
          await wait(850)
        }
        next()
      }
    }
  }
  begin()
  return () => {
    wait.stop()
    quiet(false)
    if (!trial) stop()
  }
}

export function Guide({ start }) {
  const { mode } = useSettings()
  const error = useStore(cameraError)
  const [{ title, message, mark, at, isProblem, problemAt }, show] = useState({})
  const waiting = useRef(null)
  const eye = start === 'eyeCamera' || start === 'remove'
  const text = (!eye && error) || message
  const other = mode === 'blink' ? 'switch' : 'blink'

  useEffect(() => {
    const { mode, [mode]: before } = settings.get()
    const wait = (waiting.current = createWait())
    if (eye) return headset(start, show, wait)
    let isDone = false
    quiet(true)
    centering.set(false)
    run(start, show, wait).then((answer) => {
      isDone = answer
      close()
    })
    return () => {
      wait.stop()
      quiet(false)
      if (isDone) return
      // What worked before works again. Who had nothing yet keeps what was recorded.
      if (!before.points || isCalibrated(before.points)) keep({ [mode]: before })
      centerAgain()
    }
  }, [start, eye])

  useEffect(() => {
    if (text) speak(text, () => {})
  }, [text])

  const answer = (act) => () => (!problemAt || isMeantFor(problemAt)) && act()
  function useOther() {
    close()
    tryOut({ mode: other })
  }
  const rows = [[
    { id: 'close', label: 'Stop', run: answer(close) },
    isProblem && { id: 'again', label: 'Try again', run: answer(() => waiting.current.finish(true)) },
    isProblem && !eye && { id: 'other', label: `${modes[other].label} instead`, run: answer(useOther) },
    { id: 'help', label: 'Help', icon: TriangleAlert, tone: 'danger', run: alarm.start },
  ].filter(Boolean)]
  const nav = useGridNav(rows, { onBack: answer(close), isDialog: true })

  return (
    <div className="large-text guide" role="dialog" aria-modal="true" aria-label="Calibration" data-direct>
      <p>{title}</p>
      <div className="guide-field">
        <h2 role="status">{text}</h2>
        {(eye || !error) && mark !== undefined && <strong data-point={at}>{mark}</strong>}
      </div>
      <Rows rows={rows} nav={nav} />
    </div>
  )
}
