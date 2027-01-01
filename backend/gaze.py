import asyncio
import logging
from collections import Counter, deque

from fastapi import APIRouter, Request, WebSocket, WebSocketDisconnect
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field

from backend.streams import Sensor, Stream, latest, save

router = APIRouter()
NONE = {"name": "NONE", "label": 0, "confidence": 0.0, "ready": False}


class Settings(BaseModel):
    stable_window_size: int = Field(3, ge=3, le=15)
    min_confidence: float = Field(0.5, ge=0.3, le=0.95)
    low_conf_reset_frames: int = Field(3, ge=1, le=30)
    stale_timeout_ms: int = Field(1000, ge=300, le=5000)


def load():
    import cv2
    import numpy as np

    from eye_tracking.model import LABELS, load_model, predict

    cv2.setNumThreads(1)
    model = load_model()

    def infer(jpeg):
        frame = cv2.imdecode(np.frombuffer(jpeg, np.uint8), cv2.IMREAD_COLOR)
        if frame is None:
            return 0, "NONE", 0
        label, confidence = predict(model, frame)
        return label, LABELS[label], confidence

    return infer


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
            infer = await asyncio.to_thread(load)
        except Exception:
            logging.getLogger(__name__).exception("Gaze model unavailable.")
            self.status = "off"
            return
        self.status = "ready"
        while True:
            generation, data = await self.frames.get()
            if generation != self.generation:
                continue
            try:
                result = await asyncio.to_thread(infer, data)
            except Exception:
                logging.getLogger(__name__).exception("Could not read the eye picture.")
                result = 0, "NONE", 0
            if generation == self.generation:
                self.smooth(*result)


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
