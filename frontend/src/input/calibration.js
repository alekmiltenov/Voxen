// The numbers behind the webcam control. A point is { x, y }: x grows to the person's right and y downwards, like on the
// screen in front of them. Its left and right say how far the eyelids are closed, from 0 to 1.

export const steps = ['CENTER', 'LEFT', 'RIGHT', 'UP', 'DOWN']
export const names = { CENTER: 'Middle', LEFT: 'Left', RIGHT: 'Right', UP: 'Up', DOWN: 'Down', BLINK: 'Blink' }
const axes = { LEFT: ['x', -1], RIGHT: ['x', 1], UP: ['y', -1], DOWN: ['y', 1] }

export function median(values) {
  const sorted = values.toSorted((a, b) => a - b)
  const half = Math.floor(sorted.length / 2)
  return (sorted[half] + sorted[sorted.length - 1 - half]) / 2
}

// One step of the calibration: the typical point, how much it trembles, and how far the lids are closed if the eyes are
// open or shut. A few pictures that went wrong cannot move these much.
export function measure(samples) {
  if (samples.length < 6) return null
  const middle = (value) => median(samples.map(value))
  const x = middle((point) => point.x)
  const y = middle((point) => point.y)
  return {
    x,
    y,
    dx: middle((point) => Math.abs(point.x - x)),
    dy: middle((point) => Math.abs(point.y - y)),
    open: middle(({ left, right }) => Math.max(left, right)),
    shut: middle(({ left, right }) => Math.min(left, right)),
  }
}

// points has what was measured for every step, the directions as the distance from the middle.
// How far a movement has to go is half of what this person did in the calibration, so that a weak "up" counts as much as
// a strong "left". Directions that were not clear get the fallback.
export function thresholds(points, fallback) {
  return Object.fromEntries(Object.entries(axes).map(([direction, [axis, sign]]) => {
    const distance = sign * points[direction][axis]
    const trembling = Math.max(points[direction]['d' + axis], points.CENTER['d' + axis])
    return [direction, distance > Math.max(0.005, 4 * trembling) ? distance / 2 : fallback]
  }))
}

export function directionOf({ x, y }, limits) {
  const horizontal = x < 0 ? 'LEFT' : 'RIGHT'
  const vertical = y < 0 ? 'UP' : 'DOWN'
  const h = Math.abs(x) / limits[horizontal]
  const v = Math.abs(y) / limits[vertical]
  if (Math.max(h, v) < 1) return 'CENTER'
  return h >= v ? horizontal : vertical
}

// Whether a step would be recognized after this calibration.
export function isClear(step, points, lids) {
  if (step === 'CENTER') return true
  if (step === 'BLINK') return lids.shut - lids.open > 0.15
  return directionOf(points[step], thresholds(points, Infinity)) === step
}
export const isCalibrated = (points) => steps.every((step) => isClear(step, points))

// Where the middle is. It follows slowly while the person rests there. A direction that is held for very long is none:
// the person or the camera has moved. Then the middle follows as well, so that nobody is stuck until help comes.
const RESTING_MS = 800
const HELD_MS = 6000
const FOLLOWING_MS = 15000

export function createMiddle({ x, y }) {
  let held, since, last
  return {
    offset: (point) => ({ x: point.x - x, y: point.y - y }),
    follow(point, direction, time) {
      if (direction !== held) {
        held = direction
        since = time
      } else if (time - since > (direction === 'CENTER' ? RESTING_MS : HELD_MS)) {
        const part = 1 - Math.exp((last - time) / FOLLOWING_MS)
        x += (point.x - x) * part
        y += (point.y - y) * part
      }
      last = time
    },
  }
}

// lids says how far the eyelids of this person are closed when the eyes are open, and when they are shut. Glasses,
// drooping lids and the place of the camera change that a lot.
const level = ({ open, shut }, part) => open + (shut - open) * part
export const isClosed = ({ left, right }, lids) => Math.max(left, right) > level(lids, 0.5)

// A blink on purpose: both eyes closed for 0.3 to 1.5 seconds. Its duration when they open again. Shorter is a normal
// blink, longer is a rest. A wink, a lost face (null) or a missing picture is none.
export function createBlink() {
  let wasOpen = false
  let shutAt, last
  function forget() {
    wasOpen = false
    shutAt = undefined
  }
  function check(eyes, time, lids) {
    if (!eyes || time - last > 200) forget()
    last = time
    if (!eyes) return false
    const least = Math.min(eyes.left, eyes.right)
    if (least > level(lids, 0.7)) {
      if (wasOpen) shutAt ??= time
      return false
    }
    if (Math.max(eyes.left, eyes.right) > level(lids, 0.35)) {
      if (least < level(lids, 0.15)) forget()
      return false
    }
    const duration = time - shutAt
    wasOpen = true
    shutAt = undefined
    return duration >= 300 && duration <= 1500 ? duration : false
  }
  check.isPending = () => shutAt !== undefined && last - shutAt < 1500
  return check
}
