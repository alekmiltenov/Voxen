import { EyeClosed, ScanFace, Webcam } from 'lucide-react'
import { createStore } from '../store.js'
import { createBlink, directionOf, follow, measure, steps, thresholds } from './calibration.js'

export const centering = createStore(false)
let timeout, running = false
export function centerAgain() {
  if (!running) return
  centering.set(true)
  clearTimeout(timeout)
  timeout = setTimeout(() => centering.set(false), 6000)
}
export const guide = createStore(null)
export const live = createStore(null)
export const cameraError = createStore('')

const errors = {
  NotAllowedError: 'Allow camera access in the browser, then try again.',
  NotFoundError: 'No camera found. Connect a webcam and try again.',
  NotReadableError: 'Camera unavailable. Close other camera apps and try again.',
}

function readFace(result, head) {
  const scores = result.faceBlendshapes[0]?.categories
  if (!scores) return null
  const b = Object.fromEntries(scores.map(({ categoryName, score }) => [categoryName, score]))
  const left = b.eyeBlinkLeft
  const right = b.eyeBlinkRight
  const matrix = result.facialTransformationMatrixes[0].data
  // The webcam faces the person. Mirror horizontal motion so their right is screen right.
  const x = head ? -matrix[8] : (b.eyeLookInLeft + b.eyeLookOutRight - b.eyeLookOutLeft - b.eyeLookInRight) / 2
  const y = head ? -matrix[9] : (b.eyeLookDownLeft + b.eyeLookDownRight - b.eyeLookUpLeft - b.eyeLookUpRight) / 2
  return { x, y, left, right, closed: Math.max(left, right) > 0.45 }
}

function start(report, options, head = false) {
  const blink = createBlink()
  const samples = []
  let stopped = false
  let stream, face, frame, last, center, previous, limits
  let since = performance.now()
  let stale

  function lost() {
    clearTimeout(stale)
    since = performance.now()
    blink(null, performance.now())
    samples.length = 0
    live.set(null)
    report('NONE')
  }

  function process(point, now) {
    if (!point) return lost()
    clearTimeout(stale)
    stale = setTimeout(lost, 500)
    const pressed = blink(point, now)
    const { points, middle, shift, selectBy } = options()
    if (!points) {
      live.set({ ...point, pressed })
      return report(guide.get() ? 'NONE' : pressed ? 'BLINK' : point.closed ? 'CLOSED' : 'CENTER')
    }
    if (previous !== options()) {
      if (previous?.points !== points) center = { ...points.CENTER }
      previous = options()
      limits = thresholds(points, 0.12)
      for (const key of Object.keys(limits)) limits[key] *= 0.75 + middle * 5
    }
    if (!centering.get()) samples.length = 0
    if (centering.get() && !guide.get()) {
      if (!point.closed) samples.push(point)
      if (samples.length < 24) return report('NONE')
      center = measure(samples)
      samples.length = 0
      centering.set(false)
    }
    const offset = { x: point.x - center.x, y: point.y - center.y - shift / 5 }
    const direction = point.closed ? 'NONE' : directionOf(offset, limits)
    if (direction !== 'CENTER' || guide.get()) since = now
    else if (last && now - since > 800) follow(center, point, now - last)
    live.set({ ...point, pressed, offset, limits, direction })
    report(guide.get() ? 'NONE' : pressed && selectBy === 'BLINK' ? 'BLINK' : direction)
  }

  function stop() {
    stopped = true
    running = false
    document.removeEventListener('visibilitychange', lost)
    cleanupVideo?.()
    stream?.getTracks().forEach((track) => track.stop())
    face?.close()
    face = null
    clearTimeout(stale)
    clearTimeout(timeout)
    centering.set(false)
    live.set(null)
  }

  function fail(error) {
    if (stopped) return
    cameraError.set(errors[error.name] ?? 'Camera failed. Check the webcam and reload Voxen.')
    lost()
    stop()
  }

  async function open() {
    if (!navigator.mediaDevices) throw new DOMException('', 'NotFoundError')
    stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user', frameRate: { ideal: 30 } } })
    if (stopped) return stream.getTracks().forEach((track) => track.stop())
    const video = Object.assign(document.createElement('video'), { srcObject: stream, muted: true, playsInline: true })
    await video.play()
    const { loadFace } = await import('./face.js')
    if (stopped) return
    face = await loadFace()
    if (stopped) return face.close()
    running = true
    if (!guide.get() && options().points && !options().trained) centerAgain()
    const track = stream.getVideoTracks()[0]
    track.onended = () => fail({ name: 'NotReadableError' })
    track.onmute = () => !stopped && lost
    document.addEventListener('visibilitychange', lost)
    const look = (now) => {
      try {
        frame = video.requestVideoFrameCallback(look)
        if (document.hidden || track.muted) return lost()
        if (now - last > 250) lost()
        process(readFace(face.detectForVideo(video, now), head), now)
        last = now
      } catch (error) {
        fail(error)
      }
    }
    frame = video.requestVideoFrameCallback(look)
    cleanupVideo = () => video.cancelVideoFrameCallback(frame)
  }

  let cleanupVideo
  cameraError.set('')
  open().catch(fail)
  return () => {
    stop()
    cameraError.set('')
  }
}

const points = Object.fromEntries(steps.map((key) => [key, { x: 0, y: 0, dx: 0, dy: 0 }]))
const defaults = { points, trained: false, middle: 0.05, shift: 0 }
const camera = { start, detail: 'with the webcam', lost: 'The webcam does not see your face', camera: true }
export const webcam = { ...camera, label: 'Eyes', icon: Webcam, defaults }
export const webcamHead = { ...camera, label: 'Head', icon: ScanFace, defaults, start: (report, options) => start(report, options, true) }
export const blink = { ...camera, label: 'Blink', icon: EyeClosed, scanning: true }
