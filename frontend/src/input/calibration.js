export const steps = ['CENTER', 'LEFT', 'RIGHT', 'UP', 'DOWN']
const axes = { LEFT: 'x', RIGHT: 'x', UP: 'y', DOWN: 'y' }
const sign = { LEFT: -1, RIGHT: 1, UP: -1, DOWN: 1 }

export function median(values) {
  values.sort((a, b) => a - b)
  const half = Math.floor(values.length / 2)
  return (values[half] + values[values.length - 1 - half]) / 2
}

// Store only the typical point and its jitter. A few stray frames cannot move either much.
export function measure(samples) {
  const valid = samples.filter((point) => point && !point.closed)
  if (valid.length < 6) return null
  const x = median(valid.map((p) => p.x))
  const y = median(valid.map((p) => p.y))
  return { x, y, dx: median(valid.map((p) => Math.abs(p.x - x))), dy: median(valid.map((p) => Math.abs(p.y - y))) }
}

export function thresholds(points, fallback) {
  const limits = {}
  for (const [direction, axis] of Object.entries(axes)) {
    const point = points[direction]
    const center = points.CENTER
    const distance = sign[direction] * (point[axis] - center[axis])
    const noise = Math.max(point['d' + axis], center['d' + axis])
    limits[direction] = distance > Math.max(0.005, 4 * noise) ? distance / 2 : fallback
  }
  return limits
}

export function directionOf({ x, y }, limits) {
  const horizontal = x < 0 ? 'LEFT' : 'RIGHT'
  const vertical = y < 0 ? 'UP' : 'DOWN'
  const h = Math.abs(x) / limits[horizontal]
  const v = Math.abs(y) / limits[vertical]
  if (Math.max(h, v) < 1) return 'CENTER'
  return h >= v ? horizontal : vertical
}

export function unclear(points) {
  const limits = thresholds(points, Infinity)
  return steps.slice(1).filter((key) => {
    const x = points[key].x - points.CENTER.x
    const y = points[key].y - points.CENTER.y
    return directionOf({ x, y }, limits) !== key
  })
}

export function follow(center, point, ms) {
  const weight = 1 - Math.exp(-Math.min(ms, 200) / 15000)
  center.x += (point.x - center.x) * weight
  center.y += (point.y - center.y) * weight
}

// Require open eyes on both sides. A lost face, a stalled camera or a wink breaks the sequence.
export function createBlink() {
  let open = false
  let start, last
  return (eyes, now) => {
    if (!eyes || now - last > 200) {
      open = false
      start = undefined
    }
    last = now
    if (!eyes) return false
    const { left, right } = eyes
    if (left > 0.55 && right > 0.55) {
      if (open) start ??= now
      return false
    }
    if (left > 0.35 || right > 0.35) {
      if (Math.min(left, right) < 0.2) {
        open = false
        start = undefined
      }
      return false
    }
    const duration = now - start
    open = true
    start = undefined
    return duration >= 300 && duration <= 1500
  }
}
