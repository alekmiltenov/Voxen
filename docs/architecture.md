# Architecture

Voxen turns small movements (a gaze, a head tilt, one switch) into speech and actions.

> This is the design the open issues are bringing the code to. Until they are closed, some paths below still differ.

```mermaid
flowchart LR
  subgraph Sensors
    W[Webcam]
    E[ESP32-S3<br/>eye camera + head IMU]
    K[Keyboard or switch]
  end
  subgraph Browser["Browser: frontend/"]
    M[MediaPipe<br/>gaze estimate]
    I[Input engine<br/>direction to command]
    U[Screens]
    T[Text to speech]
  end
  subgraph Server["Local server: backend/"]
    G[Gaze CNN<br/>eye_tracking/]
    H[Head tilt]
    S[Suggestions<br/>language model + common phrases<br/>+ your own habits]
    D[(Learned words)]
  end
  W --> M --> I
  E -- JPEG frames --> G --> I
  E -- acceleration --> H --> I
  K --> I
  I --> U --> T
  U <--> S <--> D
  U -- emergency --> X[SMS via Twilio]
  U -- chat --> Q[Groq]
```

Everything a person needs in order to be heard works without the internet. Only the emergency SMS and the AI chat
need it.

| Folder | What it is |
| --- | --- |
| `backend/` | FastAPI server. Run from the repository root: `python -m uvicorn backend.main:app` |
| `eye_tracking/` | The gaze model: collect data, train, predict |
| `phrases/` | Everyday messages, so that suggestions are useful from the first day |
| `firmware/` | Sketch for the XIAO ESP32-S3 Sense, see [firmware.md](firmware.md) |
| `frontend/` | React app. The server delivers the built app at `/` |

## HTTP API

Errors always use a 4xx or 5xx status and `{"detail": "a sentence a person can read"}`.

| Request | Body | Answer |
| --- | --- | --- |
| `GET /api/health` | | `{"store": "sqlite" \| "mongodb" \| "memory" (nothing is kept), "suggestions": "loading" \| "ready" \| "off", "gaze": "loading" \| "ready" \| "off", "camera": bool, "head": bool, "sms": bool, "chat": bool}` |
| `GET /api/vocab/starters?limit=12` | | `{"starters": [{"word": "help", "count": 3}]}` |
| `POST /api/vocab/sentence` | `{"words": ["I", "need", "water"]}` | `{"stored": 3}` |
| `POST /api/emergency` | none | `{"message": "SMS delivered"}`. An alert that did not go out is always an error. 504 means that Twilio's answer was lost: nobody knows whether the SMS went out |
| `POST /api/chat` | `{"messages": [{"role": "user" \| "assistant", "text": "Hi"}]}` | `{"reply": "Hello!", "suggestions": ["How are you?"]}` |
| `GET`, `POST /api/head/settings` | `{"alpha": 0.5, "threshold": 0.35, "deadzone": 0.2}`: smoothing (1 is none), the tilt in g that starts a direction, and the tilt below which it ends | the same object |
| `POST /api/head/recenter` | none | `{"x": 0.02, "y": -0.1}`, the new neutral position |
| `GET`, `POST /api/cnn/settings` | `{"stable_window_size": 3, "min_confidence": 0.5, "low_conf_reset_frames": 3, "stale_timeout_ms": 1000}`: a direction counts if more than half of the last pictures agree | the same object |
| `GET /api/calibration` | | `{"loading": false, "saved": true, "repeat": false, "target": null}`. `repeat`: the model is another one now, or the file is damaged. `target`: what the person is asked to do, which the simulator follows |
| `GET /api/camera/stream` | | MJPEG stream of the eye camera |

## WebSockets

| Path | Direction | Messages |
| --- | --- | --- |
| `/ws/suggest` | both | app sends `{"id": 7, "words": ["I", "need"], "prefix": "", "top_k": 8}`, server answers `{"id": 7, "suggestions": [{"word": "water", "score": 0.4}]}`. `prefix` is the part of the next word typed so far, and only words that start with it come back. `id` returns unchanged, so a late answer can be recognized |
| `/ws/calibration` | both | Send `"CENTER"`, `"LEFT"`, `"RIGHT"`, `"UP"`, `"DOWN"` and `"CLOSED"` twice, first to record 10 pictures per step within 3 seconds after settling and then to practise. Wait for `{"done":"CENTER"}` after each step. The last step or a single `"remove"` starts `{"trial":true}`. Send `"keep"` within 30 seconds for `{"kept":true}`. Keep the same camera connected through confirmation. Removing an inactive file returns `{"kept":true}` without a trial. For removal with another input the app confirms immediately. Disconnect to cancel. Errors give `{"detail":"..."}`. |
| `/ws/predict` | to app | `{"name": "LEFT", "label": 1, "confidence": 0.93, "ready": true}`. `"CLOSED"` has the label 0 |
| `/ws/head` | to app | `{"command": "LEFT" \| null, "timestamp": 0, "debug": {"x": 0, "y": 0, "z": 0}}`. `null` is an upright head, `"NONE"` a lost sensor |
| `/ws/esp32/camera` | from ESP32 | one binary JPEG per message, optionally preceded by `{"t_capture_ms": 0}` |
| `/ws/esp32/imu` | from ESP32 | `{"x": 0.0, "y": 0.0, "z": 1.0}` in g. Right is `+x`, down is `+y` |
| `/ws/esp32/preview` | to tools | the newest camera JPEG, used to collect training data |

## Who may connect

Other devices on the network can only deliver sensor data to `/ws/esp32/camera` and `/ws/esp32/imu`. Everything else
answers this computer only, unless `VOXEN_ALLOW_LAN=1` is set.
