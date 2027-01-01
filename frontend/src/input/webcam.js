import { EyeClosed, ScanFace, Webcam } from 'lucide-react'
import { createStore } from '../store.js'
import { createBlink, createMiddle, directionOf, isClosed, measure, steps, thresholds } from './calibration.js'

// Three ways to use the webcam: where somebody looks, how they turn the head, and blinking as the single switch.

export const centering = createStore(false) // while it measures where the middle is. The screen shows a point to look at.
export const guide = createStore(null) // what the guided calibration does, see Guide.jsx. null while it is closed.
export const live = createStore(null) // what the camera sees now, for the calibration. null without a face.
export const cameraError = createStore('') // why there is no picture, and what to do

const LOST_MS = 500 // without a new picture
const RETRY_MS = 5000
const CENTER_SAMPLES = 24
export const BLINK_MS = 500 // a blink is not the end of a direction that somebody holds
const UNCALIBRATED = 0.12 // how far to look or turn

const errors = {
  NotAllowedError: 'Allow camera access in the browser, then reload Voxen.',
  NotFoundError: 'No camera found. Connect a webcam.',
  NotReadableError: 'The camera is not available. Close other apps that use it.',
}

let hasMiddle = false // while a camera runs that tells directions
let blinking = false // a blink that can still finish a selection
export let isQuiet = false // while the calibration guide records or practises
export const isBlinking = () => blinking
export const quiet = (on) => (isQuiet = on)
guide.subscribe(() => (isQuiet = !!guide.get()))
export const centerAgain = () => hasMiddle && centering.set(true)

// The camera faces the person: what is right for them is left in the picture. MediaPipe names the eyes as they do.
const eyes = (is) => ({
  x: (is.eyeLookInLeft + is.eyeLookOutRight - is.eyeLookOutLeft - is.eyeLookInRight) / 2,
  y: (is.eyeLookDownLeft + is.eyeLookDownRight - is.eyeLookUpLeft - is.eyeLookUpRight) / 2,
})
const head = (_, pose) => ({ x: -pose[8], y: -pose[9] })

function readFace({ faceBlendshapes: [shapes], facialTransformationMatrixes: [pose] }, read) {
  if (!shapes) return null
  const is = Object.fromEntries(shapes.categories.map(({ categoryName, score }) => [categoryName, score]))
  return { ...read(is, pose.data), left: is.eyeBlinkLeft, right: is.eyeBlinkRight }
}

function start(read, report, options) {
  const blink = createBlink()
  const samples = []
  const opened = [] // how to close everything that is open
  let stopped = false
  let current = 0 // which attempt to open the camera is still wanted
  let wasCentering = false // when the camera broke
  let losing, retry, known, middle, limits, openAt, seenAt

  function lost() {
    clearTimeout(losing)
    blink(null)
    blinking = false
    live.set(null)
    report('NONE')
  }

  function see(point, time) {
    if (!point) return lost()
    clearTimeout(losing)
    losing = setTimeout(lost, LOST_MS)
    if (time - seenAt > LOST_MS) samples.length = 0 // a single picture without a face does not begin all over again
    seenAt = time
    const { points, lids, size, selectBy } = options()
    const pressed = blink(point, time, lids)
    const closed = read === eyes && isClosed(point, lids)
    if (!points) {
      blinking = !isQuiet && blink.isPending()
      live.set({ ...point, pressed })
      return report(isQuiet ? 'NONE' : pressed ? 'BLINK' : closed ? 'CLOSED' : 'CENTER', time, pressed)
    }

    if (known !== options()) {
      if (known?.points !== points) middle = createMiddle(points.CENTER)
      known = options()
      limits = thresholds(points, UNCALIBRATED)
      for (const direction in limits) limits[direction] *= size
    }
    if (centering.get()) {
      blinking = false
      if (!closed) samples.push(point)
      if (samples.length < CENTER_SAMPLES) return report('CENTER') // it sees the face, but cannot tell a direction yet
      middle = createMiddle(measure(samples))
      centering.set(false)
    }
    samples.length = 0
    const offset = middle.offset(point)
    const direction = closed ? 'NONE' : directionOf(offset, limits)
    live.set({ ...point, pressed, offset, limits, direction })
    if (isQuiet) {
      blinking = false
      return report('NONE')
    }
    blinking = selectBy === 'BLINK' && blink.isPending()
    middle.follow(point, direction, time)
    if (!closed) openAt = time
    if (pressed && selectBy === 'BLINK') report('BLINK', time, pressed)
    else if (!closed || time - openAt > BLINK_MS) report(direction)
  }

  function close() {
    current++
    while (opened.length) opened.pop()()
    hasMiddle = false
    wasCentering ||= centering.get()
    centering.set(false)
    lost()
  }

  async function open() {
    close() // never two cameras or two face models at once
    const run = current
    const isGone = () => stopped || run !== current
    try {
      if (!navigator.mediaDevices) throw new DOMException('', 'NotFoundError')
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user', frameRate: { ideal: 30 } } })
      const [track] = stream.getVideoTracks()
      if (isGone()) return track?.stop()
      opened.push(() => {
        track.onended = null
        track.stop()
      })
      track.onended = (event) => !isGone() && fail(event)
      if (track.readyState === 'ended') return fail({})
      const video = Object.assign(document.createElement('video'), { srcObject: stream, muted: true, playsInline: true })
      await video.play()
      if (isGone()) return
      const { loadFace } = await import('./face.js') // large, so only when somebody uses the webcam
      if (isGone()) return
      const face = await loadFace()
      if (isGone()) return face.close()
      opened.push(() => face.close())

      let frame, last
      function look(time) {
        if (isGone()) return
        frame = video.requestVideoFrameCallback(look)
        try {
          if (time - last > LOST_MS) lost()
          last = time
          see(document.hidden || track.muted ? null : readFace(face.detectForVideo(video, time), read), time)
        } catch (error) {
          fail(error)
        }
      }
      opened.push(() => video.cancelVideoFrameCallback(frame))
      hasMiddle = !!options().points
      if (!isQuiet || wasCentering) centerAgain()
      look(performance.now())
      if (isGone()) return
      wasCentering = false
      cameraError.set('')
    } catch (error) {
      if (!isGone()) fail(error)
    }
  }

  // Somebody who controls Voxen with the camera cannot repair it. So it tries again until the camera is back.
  function fail({ name } = {}) {
    if (stopped) return
    close()
    clearTimeout(retry)
    cameraError.set(errors[name] ?? 'The camera stopped. Check the webcam.')
    if (name !== 'NotAllowedError') retry = setTimeout(open, RETRY_MS)
  }

  open()
  return () => {
    stopped = true
    clearTimeout(retry)
    close()
    cameraError.set('')
  }
}

const camera = { detail: 'with the webcam', lost: 'The webcam does not see your face', camera: true }
const lids = { open: 0.1, shut: 0.75 }
const points = Object.fromEntries(steps.map((step) => [step, { x: 0, y: 0, dx: 0, dy: 0, open: lids.open }]))
const defaults = { points, lids, size: 1 }

export const webcam = { ...camera, label: 'Eyes', icon: Webcam, defaults, start: (...how) => start(eyes, ...how) }
export const webcamHead = { ...camera, label: 'Head', icon: ScanFace, defaults, start: (...how) => start(head, ...how) }
export const blink = { ...camera, label: 'Blink', icon: EyeClosed, scanning: true, defaults: { lids }, start: (...how) => start(eyes, ...how) }
