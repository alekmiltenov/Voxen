const ARM = 'M51 117 C37 116 32 128 31 144 C30 174 26 204 20 234 C17 248 15 262 20 268 C26 273 32 268 34 258 C36 244 39 232 42 220 C48 198 52 180 52 160 Z'
const LEG = 'M65 268 H95 C95 300 93 336 92 366 C92 396 90 424 89 446 L91 464 H64 C63 458 72 455 74 446 C73 420 69 400 70 372 C71 344 63 320 65 268 Z'
const BACK = 'M63 115 C75 109 88 108 100 108 C112 108 125 109 137 115 C136 140 131 165 131 192 C131 216 135 236 135 254 H65 C65 236 69 216 69 192 C69 165 64 140 63 115 Z'
const shapes = {
  head: 'M100 10 C119 10 126 24 126 40 C126 58 114 75 100 75 C86 75 74 58 74 40 C74 24 81 10 100 10 Z',
  neck: 'M91 88 H109 V96 H91 Z',
  chest: 'M63 115 C75 109 88 108 100 108 C112 108 125 109 137 115 C136 140 132 162 131 186 H69 C68 162 64 140 63 115 Z',
  stomach: 'M69 199 H131 C131 216 135 236 135 254 H65 C65 236 69 216 69 199 Z',
  'right-arm': ARM,
  'right-leg': LEG,
  'left-arm': ARM,
  'left-leg': LEG,
}
const MIRRORED = 'matrix(-1 0 0 1 200 0)'

// A person from the front, so their left arm is on the right side of the picture. To show the back they turn round.
// markOf(part) says how it lights up: 'here' if it has the focus, 'chosen' if it was chosen, otherwise not at all.
export function Body({ markOf }) {
  const back = markOf('back')
  return (
    <div className="body" aria-hidden>
      <p>{back ? 'Left' : 'Right'}</p>
      <p>{back ? 'Right' : 'Left'}</p>
      <svg viewBox="8 2 184 470" preserveAspectRatio="xMidYMin">
        {Object.entries(shapes).map(([part, shape]) => (
          <path key={part} d={shape} transform={part.startsWith('left') ? MIRRORED : undefined} data-mark={markOf(part)} />
        ))}
        {back ? <><path d={BACK} data-mark={back} /><path className="spine" d="M100 124 V246" /></> : <path className="face" d="M90 40 h.1 M110 40 h.1 M94 57 h12" />}
      </svg>
    </div>
  )
}
