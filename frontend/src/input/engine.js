// Turns the directions a sensor reports into commands. The same rules for eyes, head and everything that follows.
//
// steadyMs  a direction counts after it was steady for this long
// selectBy  the direction that selects when held: LEFT, RIGHT, UP, DOWN or CENTER
// holdMs    how long to hold it
// repeat    keep moving every repeatMs while another direction is held
//
// Call it with every sample. Nothing happens between samples, so a sensor that falls silent cannot select.
// options() gives the present settings: they can change while a direction is held.

// Nobody knows what happened between two samples, so a longer pause counts only this much. Otherwise a direction from
// before the computer stood still for a second would look as if it had been held all the time, and select something.
export const LONGEST_GAP_MS = 250

export function createEngine(options) {
  let clock = 0 // the time that counts
  let last // when the last sample came
  let seen = 'NONE' // what the sensor says
  let steadyAt = 0 // when that starts to count
  let held = 'NONE' // the direction that counts
  let heldAt = 0
  let leftAt = 0 // when the middle was left, long ago if it was not seen yet. Only seeing it again ends a movement
  let begunAt // the same for the movement that a selection belongs to. For the middle, that is the one before it
  let used = 'NONE' // had its effect, and has to be released before the next one
  let moved = false // resting in the middle selects only after a movement
  let movedAt = 0
  let progress = 0

  function move(time) {
    used = held
    moved = true
    movedAt = time
    return held
  }

  function select(time) {
    used = held
    moved = false
    movedAt = time
    progress = 0
    return 'SELECT'
  }

  function next(direction, time) {
    const { steadyMs, selectBy, holdMs, repeat, repeatMs } = options()
    if (direction === 'NONE') {
      seen = held = 'NONE'
      moved = false
      progress = 0
      return null
    }
    if (direction !== seen) {
      seen = direction
      steadyAt = time + steadyMs
    }
    if (time < steadyAt) return null

    if (seen !== held) {
      const releasedEarly = held === selectBy && held !== 'CENTER' && held !== used
      const command = releasedEarly ? move(time) : null
      held = seen
      heldAt = steadyAt
      if (held !== 'CENTER') begunAt = leftAt
      if (held !== used) used = 'NONE'
      progress = 0
      if (command) return command
    }

    if (held === selectBy) {
      if (held === 'CENTER' ? !moved : held === used) return null
      progress = Math.min((time - heldAt) / holdMs, 1)
      return progress === 1 ? select(time) : null
    }
    if (held === 'CENTER') return null
    if (held !== used || (repeat && time - movedAt >= repeatMs)) return move(time)
    return null
  }

  function sample(direction, time) {
    clock += Math.min(time - (last ?? time), LONGEST_GAP_MS)
    if (direction !== 'CENTER') leftAt ??= last // nobody knows what happened since then
    last = time
    const command = next(direction, clock)
    if (direction === 'CENTER' && held === 'CENTER') leftAt = undefined
    return { command, progress, begunAt }
  }
  // For a new screen: what is seen since before was not meant for it, and has to be released first.
  sample.forget = () => {
    held = used = seen
    moved = false
    movedAt = Infinity // it does not go on moving either
    progress = 0
  }
  return sample
}
