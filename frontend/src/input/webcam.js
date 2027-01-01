import { Webcam } from 'lucide-react'
import { createStore } from '../store.js'
import { createAutoCenter } from './eyes/autoCenter.js'
import { createGazeEstimator } from './eyes/gazeEstimator.js'

const WASM = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@latest/wasm'
const MODEL = 'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task'
const FRAME_MS = 33

// True while it measures where the middle is. The screen shows a point to look at.
export const centering = createStore(false)
const autoCenter = createAutoCenter(24)
let isRunning = false

export function centerAgain() {
  if (!isRunning) return
  autoCenter.reset()
  centering.set(true)
}

function directionOf(gaze, center, { middle, shift }) {
  const x = gaze.x - center.x
  const y = gaze.y - center.y - shift
  if (Math.hypot(x, y) < Math.max(0.08 + middle, 0.15 + middle / 2)) return 'CENTER'
  if (Math.abs(x) >= Math.abs(y)) return x < 0 ? 'LEFT' : 'RIGHT'
  return y < 0 ? 'UP' : 'DOWN'
}

async function openCamera(closeLater) {
  // Large, so it is loaded only when somebody uses the webcam.
  const { FaceLandmarker, FilesetResolver } = await import('@mediapipe/tasks-vision')
  const face = await FaceLandmarker.createFromOptions(await FilesetResolver.forVisionTasks(WASM), {
    baseOptions: { modelAssetPath: MODEL },
    runningMode: 'VIDEO',
    numFaces: 1,
  })
  closeLater(() => face.close())
  const stream = await navigator.mediaDevices.getUserMedia({
    video: { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30, max: 30 } },
  })
  closeLater(() => stream.getTracks().forEach((track) => track.stop()))
  const video = Object.assign(document.createElement('video'), { srcObject: stream, muted: true, playsInline: true })
  await video.play()
  return { face, video }
}

// The eyes, seen by the webcam.
export const webcam = {
  label: 'Eyes',
  detail: 'with the webcam',
  icon: Webcam,
  lost: 'The webcam does not see your face',
  defaults: { middle: 0.05, shift: 0 },
  start(report, options) {
    const estimator = createGazeEstimator()
    const cleanup = []
    let stopped = false
    let center

    function stop() {
      stopped = true
      isRunning = false
      centering.set(false)
      while (cleanup.length) cleanup.pop()()
    }

    openCamera((close) => cleanup.push(close)).then(({ face, video }) => {
      if (stopped) return stop()
      let frame, lookedAt
      const look = () => {
        frame = requestAnimationFrame(look)
        const now = performance.now()
        if (now - lookedAt < FRAME_MS) return
        lookedAt = now
        const landmarks = face.detectForVideo(video, now).faceLandmarks[0]
        if (!landmarks) return report('NONE')
        const gaze = estimator.estimate(landmarks)
        if (centering.get()) {
          const measured = autoCenter.update(gaze)
          if (!measured.ready) return report('CENTER') // it sees the face, but cannot tell a direction yet
          center = measured.center
          centering.set(false)
        }
        report(directionOf(gaze, center, options()))
      }
      cleanup.push(() => cancelAnimationFrame(frame))
      isRunning = true
      centerAgain()
      look()
    }).catch((error) => {
      console.warn('The webcam cannot be used:', error)
      stop()
    })
    return stop
  },
}
