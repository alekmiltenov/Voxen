// Turns /api/health (or null when unreachable) into plain status items. Never claims more than the server reports.
export function describeStatus(info) {
  if (!info) {
    return [
      { id: 'server', title: 'Voxen server', state: 'Not connected', ok: false, detail: 'Start the Voxen server on this computer. Basic speaking still works without it.' },
      { id: 'store', title: 'Learned words', state: 'In browser only', ok: false, detail: 'Start the Voxen server to sync learned words to this computer.' },
      { id: 'suggestions', title: 'Word suggestions', state: 'Basic only', ok: false, detail: 'Start the Voxen server for full word suggestions.' },
      { id: 'camera', title: 'Eye camera', state: 'Off', ok: false, detail: 'Start the Voxen server and power on the ESP32 eye camera.' },
      { id: 'head', title: 'Head sensor', state: 'Off', ok: false, detail: 'Start the Voxen server and power on the ESP32 head sensor.' },
      { id: 'sms', title: 'SMS alert', state: 'Off', ok: false, detail: 'Start the Voxen server to send emergency SMS alerts.' },
      { id: 'chat', title: 'AI chat', state: 'Off', ok: false, detail: 'Start the Voxen server to use AI chat.' },
    ]
  }

  const store = info.store === 'memory'
    ? { state: 'Not saved', ok: false, detail: 'New words are forgotten when Voxen closes. Check that the server data folder is writable.' }
    : info.store === 'sqlite'
      ? { state: 'Saved', ok: true, detail: 'Learned words are saved on this computer (SQLite).' }
      : info.store === 'mongodb'
        ? { state: 'Saved', ok: true, detail: 'Learned words are saved in MongoDB.' }
        : { state: 'Unknown', ok: false, detail: 'The server did not report how learned words are stored.' }

  const suggestions = info.suggestions === 'ready'
    ? { state: 'Ready', ok: true, detail: 'Using the language model and your spoken words.' }
    : info.suggestions === 'loading'
      ? { state: 'Loading', ok: false, detail: 'The language model is starting up. Basic suggestions are used meanwhile.' }
      : { state: 'Basic only', ok: false, detail: 'The language model is off. Connect to the internet once so the server can download distilgpt2, then restart it.' }

  const camera = info.camera && info.gaze === 'ready'
    ? { state: 'Connected', ok: true, detail: 'Receiving images from the eye camera and the gaze model is ready.' }
    : info.camera && info.gaze === 'loading'
      ? { state: 'Loading', ok: false, detail: 'Eye camera is connected while the gaze model loads.' }
      : info.camera
        ? { state: 'Model off', ok: false, detail: 'Eye camera is connected, but no trained gaze model was found. Train one in eye_tracking/.' }
        : info.gaze === 'off'
          ? { state: 'Off', ok: false, detail: 'Train a gaze model in eye_tracking/ and power on the ESP32 eye camera on this network.' }
          : { state: 'Not connected', ok: false, detail: 'Power on the ESP32 eye camera on the same network as this computer.' }

  const head = info.head
    ? { state: 'Connected', ok: true, detail: 'Receiving head tilt from the headset.' }
    : { state: 'Not connected', ok: false, detail: 'Power on the ESP32 headset on the same network as this computer.' }

  const sms = info.sms
    ? { state: 'Configured', ok: true, detail: 'Twilio settings and an emergency number are set on the server.' }
    : { state: 'Off', ok: false, detail: 'Add your Twilio credentials and emergency phone number to the server .env file, then restart it.' }

  const chat = info.chat
    ? { state: 'Configured', ok: true, detail: 'A Groq API key is set on the server.' }
    : { state: 'Off', ok: false, detail: 'Add GROQ_API_KEY to the server .env file, then restart it.' }

  return [
    { id: 'server', title: 'Voxen server', state: 'Connected', ok: true, detail: 'Connected on this computer.' },
    { id: 'store', title: 'Learned words', ...store },
    { id: 'suggestions', title: 'Word suggestions', ...suggestions },
    { id: 'camera', title: 'Eye camera', ...camera },
    { id: 'head', title: 'Head sensor', ...head },
    { id: 'sms', title: 'SMS alert', ...sms },
    { id: 'chat', title: 'AI chat', ...chat },
  ]
}
