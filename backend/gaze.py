import asyncio
import hashlib
import json
import logging
from collections import Counter, deque

import numpy as np
from fastapi import APIRouter, Request, WebSocket, WebSocketDisconnect
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field

from backend.store import DATA
from backend.streams import Sensor, Stream, duplex, latest, save

router = APIRouter()
NONE = {"name": "NONE", "label": 0, "confidence": 0.0, "ready": False}


class Settings(BaseModel):
    stable_window_size: int = Field(3, ge=3, le=15)
    min_confidence: float = Field(0.5, ge=0.3, le=0.95)
    low_conf_reset_frames: int = Field(3, ge=1, le=30)
    stale_timeout_ms: int = Field(1000, ge=300, le=5000)


def load():
    import cv2

    from eye_tracking.model import LABELS, features, load_model, predict_features

    cv2.setNumThreads(1)
    model = load_model()

    digest = hashlib.sha256()
    for tensor in model.state_dict().values():
        digest.update(tensor.numpy().tobytes())

    def infer(jpeg):
        frame = cv2.imdecode(np.frombuffer(jpeg, np.uint8), cv2.IMREAD_COLOR)
        if frame is None:
            return 0, "NONE", 0, None
        vector = features(model, frame)
        label, confidence = predict_features(model, vector)
        return label, LABELS[label], confidence, vector

    return infer, digest.hexdigest()


class Camera(Sensor):
    def __init__(self, config):
        super().__init__()
        self.settings = Settings(**config.get("cnn", {}))
        self.frames = asyncio.Queue(1)
        self.preview = Stream()
        self.history = deque()
        self.generation = 0
        self.low = 0
        self.status = "loading"
        self.calibration = None
        self.saved = False
        self.repeat = False
        self.recording = False
        self.target = None
        self.vectors = Stream()

    def reset(self):
        self.generation += 1
        self.history.clear()
        self.low = 0
        self.output.publish(NONE)

    def ingest(self, msg):
        # Some cameras fill the end of the picture with zeros.
        data = (msg.get("bytes") or b"").rstrip(b"\0")
        if not (data.startswith(b"\xff\xd8") and data.endswith(b"\xff\xd9")):
            return
        self.deadline.reschedule(asyncio.get_running_loop().time() + 10)
        self.refresh(self.settings.stale_timeout_ms / 1000)
        self.preview.publish(data)
        latest(self.frames, (self.generation, data))

    def smooth(self, label, name, confidence):
        if confidence < self.settings.min_confidence:
            self.low += 1
            if self.low >= self.settings.low_conf_reset_frames:
                self.history.clear()
                self.output.publish(NONE)
            return
        self.low = 0
        self.history.append((label, name, confidence))
        while len(self.history) > self.settings.stable_window_size:
            self.history.popleft()
        winner, count = Counter(row[0] for row in self.history).most_common(1)[0]
        if count * 2 <= self.settings.stable_window_size:
            self.output.publish(NONE)  # a blink, or the first picture after a pause
            return
        votes = [row for row in self.history if row[0] == winner]
        self.output.publish(
            {
                "label": winner,
                "name": votes[-1][1],
                "ready": True,
                "confidence": round(sum(v[2] for v in votes) / count, 3),
            }
        )

    async def run(self):
        try:
            infer, self.weights = await asyncio.to_thread(load)
        except Exception:
            logging.getLogger(__name__).exception("Gaze model unavailable.")
            self.status = "off"
            return
        self.calibration, self.repeat = read(self.weights)
        self.saved = self.calibration is not None
        self.status = "ready"
        while True:
            generation, data = await self.frames.get()
            if generation != self.generation:
                continue
            try:
                label, name, confidence, vector = await asyncio.to_thread(infer, data)
            except Exception:
                logging.getLogger(__name__).exception("Could not read the eye picture.")
                label, name, confidence, vector = 0, "NONE", 0, None
            if generation == self.generation:
                if vector is not None:
                    self.vectors.publish(vector)
                    if self.calibration is not None:
                        label, name, confidence = classify(self.calibration, vector)
                self.smooth(label, name, confidence)


@router.websocket("/ws/esp32/camera")
async def camera(ws: WebSocket):
    await ws.accept()
    sensor = ws.app.state.camera
    try:
        async with asyncio.timeout(10) as deadline:
            sensor.deadline = deadline
            await sensor.receive(ws)
    except TimeoutError:
        try:
            await ws.close()
        except WebSocketDisconnect:
            pass


@router.websocket("/ws/predict")
async def predictions(ws: WebSocket):
    await ws.app.state.camera.output.serve(ws)


@router.websocket("/ws/esp32/preview")
async def preview(ws: WebSocket):
    await ws.app.state.camera.preview.serve(ws, True)


@router.get("/api/camera/stream")
async def stream(request: Request):
    async def frames():
        async for frame in request.app.state.camera.preview.items():
            yield b"--frame\r\nContent-Type: image/jpeg\r\n\r\n" + frame + b"\r\n"

    return StreamingResponse(
        frames(), media_type="multipart/x-mixed-replace; boundary=frame"
    )


@router.get("/api/cnn/settings")
async def settings(request: Request):
    return request.app.state.camera.settings


@router.post("/api/cnn/settings")
async def update(request: Request, body: Settings):
    state = request.app.state
    state.camera.settings = body
    save(state)
    return body


FILE = DATA / "calibration.json"
NAMES = ("LEFT", "RIGHT", "UP", "DOWN", "CENTER", "CLOSED")
STEPS = ("CENTER", *NAMES[:4], "CLOSED")


def unit(x):
    return x / np.maximum(np.linalg.norm(x, axis=-1, keepdims=True), 1e-8)


def fit(samples):
    mean = np.concatenate(samples).mean(axis=0)
    centres = [unit(np.asarray(group) - mean).mean(axis=0) for group in samples]
    return np.vstack([mean, unit(np.stack(centres))])


def classify(calibration, vector):
    scores = calibration[1:] @ unit(vector - calibration[0])
    best = int(scores.argmax())
    # Softmax of ten times each cosine. Close matches share the vote.
    confidence = float(1 / np.exp(10 * (scores - scores[best])).sum())
    return 0 if NAMES[best] == "CLOSED" else best + 1, NAMES[best], confidence


def read(weights):
    try:
        if FILE.stat().st_size > 500000:
            return None, True
        data = json.loads(FILE.read_text())
        rows = np.asarray(data["rows"], dtype=np.float32)
        if (
            data["weights"] == weights
            and rows.shape == (7, 2048)
            and np.isfinite(rows).all()
            and np.abs(rows).max() < 1e6
            and np.allclose(np.linalg.norm(rows[1:], axis=1), 1)
        ):
            return rows, False
    except FileNotFoundError:
        return None, False
    except (OSError, ValueError, TypeError, KeyError, OverflowError, RecursionError):
        pass
    return None, True


def write(weights, rows):
    if rows is None:
        FILE.unlink(missing_ok=True)
        return
    FILE.parent.mkdir(parents=True, exist_ok=True)
    temp = FILE.with_suffix(".tmp")
    temp.write_text(
        json.dumps({"weights": weights, "rows": rows.tolist()}, allow_nan=False)
    )
    temp.replace(FILE)


@router.get("/api/calibration")
async def status(request: Request):
    camera = request.app.state.camera
    return {
        "loading": camera.status == "loading",
        "saved": camera.saved,
        "repeat": camera.repeat,
        "target": camera.target,
    }


async def step(camera, name, candidate):
    camera.target = name
    samples = []
    hits = 0
    try:
        if candidate is None:
            await asyncio.sleep(2)  # Give the person time to look there.
        async with asyncio.timeout(3 if candidate is None else 8):
            async for vector in camera.vectors.items():
                samples.append(vector)
                if candidate is None:
                    if len(samples) == 10:
                        break
                else:
                    _, answer, confidence = classify(candidate, vector)
                    clear = answer == name and (
                        name == "CLOSED" or confidence >= camera.settings.min_confidence
                    )
                    hits = hits + 1 if clear else 0
                    if hits >= 3:
                        return samples
    except TimeoutError:
        pass
    finally:
        camera.target = None
    if not samples:
        raise ValueError("No picture from the eye camera. Check the headset.")
    if candidate is not None:
        raise ValueError(
            "Eyes closed was not recognized."
            if name == "CLOSED"
            else f"Looking {name.lower()} was not recognized."
        )
    if len(samples) < 10:
        raise ValueError(
            "Check the headset connection and try again to get 10 pictures."
        )
    return samples


async def connected_step(ws, camera, name, candidate):
    # Stop waiting for pictures as soon as the guide closes or Help covers it.
    samples = None

    async def record():
        nonlocal samples
        samples = await step(camera, name, candidate)

    await duplex(ws.receive(), record())
    return samples


@router.websocket("/ws/calibration")
async def calibrate(ws: WebSocket):
    await ws.accept()
    camera = ws.app.state.camera
    if camera.recording or camera.status != "ready":
        detail = "The eye camera is busy. Try again."
        if camera.status == "off":
            detail = "The server could not load the eye camera model."
        await ws.send_json({"detail": detail})
        await ws.close()
        return
    camera.recording = True
    previous = camera.calibration
    try:
        async with asyncio.timeout(15):
            command = await ws.receive_json()
        candidate = None
        if command == "remove" and previous is None:
            write(camera.weights, None)
            camera.repeat = False
            await ws.send_json({"kept": True})
            return
        if command != "remove":
            owner = camera.owner
            groups = {}
            for i, name in enumerate(STEPS * 2):
                if i:
                    async with asyncio.timeout(15):
                        command = await ws.receive_json()
                if command != name:
                    raise ValueError("Start calibration again.")
                samples = await connected_step(ws, camera, name, candidate)
                if samples is None:
                    return
                if camera.owner is not owner:
                    raise ValueError("The eye camera changed. Start again.")
                if i < len(STEPS):
                    groups[name] = samples
                    if len(groups) == len(STEPS):
                        candidate = fit([groups[key] for key in NAMES])
                if i < 2 * len(STEPS) - 1:
                    await ws.send_json({"done": name})
        camera.calibration = candidate
        camera.reset()
        try:
            await ws.send_json({"trial": True})
            async with asyncio.timeout(30):
                if await ws.receive_json() == "keep":
                    if candidate is not None and (
                        camera.owner is None or camera.owner is not owner
                    ):
                        raise ValueError("The eye camera changed. Start again.")
                    write(camera.weights, candidate)
                    previous = candidate
                    camera.saved = candidate is not None
                    camera.repeat = False
                    await ws.send_json({"kept": True})
        finally:
            camera.calibration = previous
            camera.reset()
    except TimeoutError:
        await ws.close()
    except WebSocketDisconnect:
        return
    except (ValueError, OSError) as error:
        await ws.send_json(
            {
                "detail": "Could not save the calibration."
                if isinstance(error, OSError)
                else str(error)
            }
        )
    finally:
        camera.recording = False
