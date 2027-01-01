import { useEffect, useState } from 'react'
import { isCalibrated, names, steps } from '../../input/calibration.js'
import { eyeNote } from '../../input/eyeCamera.js'
import { modes } from '../../input/sources.js'
import { centerAgain, guide, live } from '../../input/webcam.js'
import { get, health, listen, post } from '../../server.js'
import { useSettings } from '../../settings.js'
import { useStore } from '../../store.js'
import { percent, seconds, stepper } from './cards.js'
import { SettingsScreen } from './SettingsScreen.jsx'
import { useServerSettings } from './useServerSettings.js'

function Field() {
  const point = useStore(live)
  if (!point?.offset || point.direction === 'NONE') return <><div className="field" /><p>Waiting for open eyes</p></>
  const { offset, limits, direction } = point
  const x = offset.x / (offset.x < 0 ? limits.LEFT : limits.RIGHT)
  const y = offset.y / (offset.y < 0 ? limits.UP : limits.DOWN)
  const position = (n, edge) => Math.min(edge, Math.max(-edge, n * 40))
  return <>
    <svg className="field" viewBox="-150 -100 300 200" aria-label="Movement and thresholds">
      <path d="M-40 -100V100 M40 -100V100 M-150 -40H150 M-150 40H150" stroke="var(--secondary)" strokeDasharray="4" />
      <circle cx={position(x, 143)} cy={position(y, 93)} r="7" fill="var(--amber)" />
    </svg>
    <p>{names[direction]}</p>
  </>
}

function EyeCamera() {
  const [sample, setSample] = useState(null)
  const [missing, setMissing] = useState(false)
  useEffect(() => listen('ws/predict', setSample).close, [])
  return <>
    {missing ? <p>No picture. Check the headset.</p> :
      <img className="field" src="./api/camera/stream" alt="Headset eye camera" onError={() => setMissing(true)} />}
    <p>{sample?.ready && sample.name !== 'NONE' ? `${sample.name} · ${percent(sample.confidence)} confidence` : 'No direction yet'}</p>
  </>
}

export function Calibration({ tabs }) {
  const { mode, [mode]: values } = useSettings()
  const [view, setView] = useState(mode === 'eyeCamera')
  const [note, setNote] = useState('')
  const server = useStore(health)
  const result = useStore(eyeNote)
  const [status, setStatus] = useState({})
  useEffect(() => {
    if (!server) return
    let timer
    let stopped = false
    function refresh() {
      get('calibration').then((answer) => {
        if (stopped) return
        setStatus(answer)
        if (answer.loading) timer = setTimeout(refresh, 1000)
      }).catch((error) => eyeNote.set(error.message))
    }
    refresh()
    return () => {
      stopped = true
      clearTimeout(timer)
    }
  }, [server, result])
  const start = (kind) => {
    eyeNote.set('')
    guide.set(kind)
  }
  const [cnn, save] = useServerSettings(view ? 'cnn/settings' : null)
  const adjust = (id, title, range, show) => stepper({ id, title, range, show, value: cnn[id], set: (value) => save({ [id]: value }) })
  const neutral = () => post('head/recenter').then(() => setNote('Neutral position set.')).catch((error) => setNote(error.message))
  const cards = [
    !modes[mode].camera && { id: 'webcam', title: 'Webcam', hint: 'Choose Eyes, Head or Blink in Control to calibrate. Video stays on this computer.', buttons: [{ id: 'choose', label: 'Choose input', run: tabs.find((tab) => tab.id === 'control').run }] },
    modes[mode].camera && {
      id: 'webcam', title: `Webcam · ${modes[mode].label}`, hint: 'Video stays on this computer.',
      buttons: [
        { id: 'guide', label: 'Start calibration', run: () => guide.set('all') },
        { id: 'practice', label: 'Practice', run: () => guide.set('practice') },
      ],
    },
    values?.points && { id: 'live', title: 'Your movement', body: <Field />, buttons: [{ id: 'center', label: 'Centre again', run: centerAgain }] },
    values?.points && isCalibrated(values.points) && {
      id: 'repeat', title: 'Repeat one step',
      buttons: steps.slice(1).map((id) => ({ id, label: names[id], run: () => guide.set(id) })),
    },
    {
      id: 'head', title: 'Headset · Head tilt', hint: note || (server ? 'Hold your head in a comfortable position.' : 'Connect the Voxen server to set the middle.'),
      buttons: [{ id: 'neutral', label: 'Set neutral position', run: neutral, disabled: !server }],
    },
    {
      id: 'camera', title: 'Headset · Eye camera',
      hint: !server ? 'Connect the Voxen server to see the picture.' : !view && 'Check the picture and adjust tracking.',
      body: server && view && <EyeCamera />,
      buttons: [{ id: 'view', label: view ? 'Hide camera' : 'Show camera', run: () => setView(!view), disabled: !server }],
    },
    server && {
      id: 'eyeGuide', title: 'Eye camera calibration', wide: true,
      hint: result || (status.repeat ? 'The model changed or the calibration is damaged. Calibrate again.' : status.saved ? 'Calibration saved on this computer.' : 'Calibrate first. Recording takes about 20 seconds. Then practise each direction.'),
      body: <p>Repeat after moving the headset. Train the model if practice still fails. On five unseen days, correct directions before and after calibration were 32% to 37%, 42% to 75%, 54% to 69%, 66% to 95% and 29% to 68%. Closed eyes still counted as a direction 6% to 9% of the time on two days and 60% to 64% on two others.</p>,
      buttons: [
        { id: 'eyeStart', label: 'Calibrate eye camera', run: () => start('eyeCamera') },
        ...(status.saved || status.repeat ? [{ id: 'remove', label: 'Remove calibration', run: () => start('remove') }] : []),
      ],
    },
    ...(cnn ? [
      adjust('stable_window_size', 'Frames to compare', [3, 15, 1]),
      adjust('min_confidence', 'Minimum confidence', [0.3, 0.95, 0.05], percent),
      adjust('low_conf_reset_frames', 'Unclear frames before reset', [1, 30, 1]),
      adjust('stale_timeout_ms', 'Time without a picture before reset', [300, 5000, 100], seconds),
    ] : []),
  ].filter(Boolean)
  return <SettingsScreen tabs={tabs} cards={cards} />
}
