// Where the focus goes. A screen is a list of rows, a row is a list of items with an id.
//
// The focus is { id, row, col, picked, turns }. The last two belong to scanning with a single switch: rows light up
// in turn, a press picks the row, then its items light up in turn. picked says that this has happened, turns counts
// how often the items were gone through. After two turns it goes back to the rows.

export const TURNS = 2

export const usable = (rows) => rows.map((row) => row.filter((item) => !item.disabled)).filter((row) => row.length)

const at = (rows, row, col, more) => ({ id: rows[row][col].id, row, col, picked: false, turns: 0, ...more })

// The same item after the screen has changed, or the nearest place that still exists.
export function settle(rows, focus) {
  for (const [row, items] of rows.entries()) {
    const col = items.findIndex((item) => item.id === focus.id)
    if (col >= 0) return at(rows, row, col, { picked: !!focus.picked, turns: focus.turns ?? 0 })
  }
  if (!rows.length) return { row: 0, col: 0, ...focus }
  const row = Math.min(focus.row ?? 0, rows.length - 1)
  return at(rows, row, Math.min(focus.col ?? 0, rows[row].length - 1))
}

// span(id) gives the left and right edge of an item on the screen. Rows have different lengths, so up and down go to
// the item that is nearest horizontally.
export function move(rows, { id, row, col }, direction, span) {
  if (direction === 'LEFT' || direction === 'RIGHT') {
    const count = rows[row].length
    return at(rows, row, (col + (direction === 'LEFT' ? count - 1 : 1)) % count, { picked: true })
  }
  const next = row + (direction === 'UP' ? -1 : 1)
  if (!rows[next]) return at(rows, row, col, { picked: true })

  const middle = ([left, right]) => (left + right) / 2
  const from = middle(span(id))
  const distance = (item) => {
    const [left, right] = span(item.id)
    return [Math.max(left - from, from - right, 0), Math.abs(middle([left, right]) - from)]
  }
  const nearer = (a, b) => a[0] - b[0] || a[1] - b[1]
  const distances = rows[next].map(distance)
  const best = distances.reduce((best, d, i) => (nearer(d, distances[best]) < 0 ? i : best), 0)
  return at(rows, next, best, { picked: true })
}

// The next row or item lights up.
export function scan(rows, { row, col, picked, turns }) {
  if (!picked) return at(rows, (row + 1) % rows.length, 0)
  if (turns < TURNS && col + 1 < rows[row].length) return at(rows, row, col + 1, { picked, turns })
  return turns + 1 < TURNS ? at(rows, row, 0, { picked, turns: turns + 1 }) : at(rows, row, 0)
}

// A press picks the row. In a picked row, or in a row with only one item, there is nothing left to pick: null.
export const pick = (rows, { row, picked }) => (picked || rows[row].length === 1 ? null : at(rows, row, 0, { picked: true }))
