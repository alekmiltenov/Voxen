import { change, limits, tryOut } from '../../settings.js'

// A setting as a card: { id, title, hint, buttons, value }. The buttons are items for useGridNav. Their name is what a
// screen reader and the spoken focus say: "Off" alone would not tell what is off.

const plain = (value) => String(value)
export const seconds = (ms) => `${ms / 1000} s`
export const percent = (part) => `${Math.round(part * 100)} %`

// options: [{ value, label, detail, icon }]
export function choice({ id, title, hint, value, options, set }) {
  const buttons = options.map((option) => ({
    ...option,
    id: `${id} ${option.value}`,
    name: [`${title}:`, option.label, option.detail].filter(Boolean).join(' '),
    isOn: option.value === value,
    run: () => set(option.value),
  }))
  return { id, title, hint, buttons }
}

export const onOff = (card) => choice({ ...card, options: [{ value: false, label: 'Off' }, { value: true, label: 'On' }] })

// Minus, value, plus. range is [smallest, largest, step].
// harder: 1 if more of it makes control harder, -1 if less does. One step too far, and somebody could not even take it
// back. So they have to show that it still works, unless a helper clicked.
export function stepper({ id, title, hint, value, set, range = limits[id], show = plain, less = 'Less', more = 'More', harder = 0 }) {
  const [smallest, largest, step] = range
  const go = (by) => ({ isTrusted }) =>
    set(Math.min(Math.max(Math.round((value + by) * 100) / 100, smallest), largest), by * harder > 0 && !isTrusted ? tryOut : change)
  return {
    id,
    title,
    hint,
    value: show(value),
    // At the end of the range they stay reachable, so that the focus does not jump.
    buttons: [
      { id: `${id} less`, sign: '−', name: `${title}: ${less}`, isAtEnd: value <= smallest, run: go(-step) },
      { id: `${id} more`, sign: '+', name: `${title}: ${more}`, isAtEnd: value >= largest, run: go(step) },
    ],
  }
}
