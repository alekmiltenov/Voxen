// A person for webcam.check.js, who sits in front of a webcam that is not there. The face is drawn and belongs to nobody,
// but the face model takes it for a real one. The person does what the guided calibration asks. Otherwise they look or
// turn to window.goal, and window.blink() closes their eyes for half a second. With window.isAway nobody sits there.
//
// One function, because the browser gets a copy of it.
export function drawnPerson() {
  // Right and up, from where the person sits: degrees for the head, -1 to 1 for the eyes. Closed lids are 0.
  const resting = { turn: 0, nod: 0, lookX: 0, lookY: 0, lids: 1 }
  const now = { ...resting }
  window.goal = {}

  const canvas = Object.assign(document.createElement('canvas'), { width: 640, height: 480 })
  const c = canvas.getContext('2d')
  navigator.mediaDevices.getUserMedia = async () => (window.webcam = canvas.captureStream(25))
  setInterval(() => {
    for (const key in now) now[key] += ((window.goal[key] ?? resting[key]) - now[key]) * (key === 'lids' ? 0.6 : 0.35)
    const trembling = (size) => (Math.random() - 0.5) * size // nobody is perfectly still
    draw({ turn: now.turn + trembling(0.6), nod: now.nod + trembling(0.6), lookX: now.lookX + trembling(0.04), lookY: now.lookY + trembling(0.04), lids: now.lids })
  }, 40)

  function draw({ turn, nod, lookX, lookY, lids }) {
    const yaw = (-turn * Math.PI) / 180 // the camera faces the person, so their right is on the left of the picture
    const pitch = (nod * Math.PI) / 180
    // Where a point of the face is in the picture. The head is shaped like an egg, "out" is how far something sticks out.
    function at([x, y, out = 0]) {
      const z = 112 * Math.sqrt(Math.max(0, 1 - (x / 104) ** 2 - (y / 142) ** 2)) + out
      const depth = z * Math.cos(yaw) - x * Math.sin(yaw)
      return [320 + x * Math.cos(yaw) + z * Math.sin(yaw), 240 + y * Math.cos(pitch) - depth * Math.sin(pitch)]
    }
    function path(points) {
      c.beginPath()
      points.forEach((point) => c.lineTo(...at(point)))
    }
    const fill = (color, points) => (path(points), (c.fillStyle = color), c.fill())
    const line = (color, size, points) => (path(points), (c.strokeStyle = color), (c.lineWidth = size), c.stroke())
    const curve = (point) => Array.from({ length: 25 }, (_, i) => point(i / 24, Math.sin((i / 24) * Math.PI)))
    const circle = (x, y, r) => curve((t) => [x + r * Math.cos(t * 2 * Math.PI), y + r * Math.sin(t * 2 * Math.PI)])
    const oval = (color, y, rx, ry) => (c.beginPath(), c.ellipse(320, y, rx, ry, 0, 0, 7), (c.fillStyle = color), c.fill())

    c.fillStyle = '#8295a0'
    c.fillRect(0, 0, 640, 480)
    if (window.isAway) return
    oval('#3a2a20', 218, 122, 150) // hair
    oval('#dfb090', 240, 104, 142)
    fill('#3a2a20', [...curve((t, arc) => [-104 + 208 * t, -84 - 26 * arc]), [104, -142], [-104, -142]])
    for (const side of [-1, 1]) {
      const x = side * 42
      const upper = curve((t, arc) => [x - 22 + 44 * t, -18 + 9 * (1 - lids) - 2 * lookY - 11 * lids * arc])
      const lower = curve((t, arc) => [x + 22 - 44 * t, -18 + (2.8 + 4.2 * lids) * arc])
      c.save()
      fill('#f4f1ec', [...upper, ...lower])
      c.clip()
      fill('#5a3a22', circle(x - lookX * 12, -19 - lookY * 6, 9.5))
      fill('#0c0807', circle(x - lookX * 12, -19 - lookY * 6, 4))
      c.restore()
      if (lids < 0.98) fill('#d3a083', [...upper, ...curve((t, arc) => [x + 24 - 48 * t, -31 - 7 * arc])])
      line('#2b1a12', 3, upper)
      line('#3a281e', 7, curve((t) => [x + side * (54 * t - 26), -45 - 8 * Math.sin(t * 2.4)])) // eyebrow
    }
    line('#96614c', 2, curve((t, arc) => [-19 + 38 * t, 33 + 5 * arc, 16])) // nose
    fill('#b5605a', [...curve((t, arc) => [-32 + 64 * t, 74 - 8 * arc, 4]), ...curve((t, arc) => [32 - 64 * t, 74 + 12 * arc, 4])])
    line('#6d2f2c', 2, curve((t, arc) => [-32 + 64 * t, 74 + 1.5 * arc, 4]))
  }

  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
  window.blink = async () => {
    window.goal = { lids: 0 }
    await wait(550)
    window.goal = {}
    await wait(400)
  }

  // Follows the guide, and needs a moment to understand it.
  const poses = {
    'Look left': { lookX: -1 }, 'Look right': { lookX: 1 }, 'Look up': { lookY: 1 }, 'Look down': { lookY: -1 },
    'Turn your head left': { turn: -14 }, 'Turn your head right': { turn: 14 }, 'Lift your head': { nod: 10 }, 'Lower your head': { nod: -10 },
    'Close your eyes': { lids: 0 },
  }
  let heard
  setInterval(async () => {
    const text = document.querySelector('.guide h2')?.innerText
    if (!text || text === heard) return
    heard = text
    await wait(600)
    window.goal = poses[text] ?? {}
    for (; text.startsWith('Blink') && text === heard; await wait(500)) await window.blink()
  }, 50)
}
