import time
from collections import deque

from fastapi import APIRouter, HTTPException, Request, WebSocket
from pydantic import BaseModel, Field, FiniteFloat, ValidationError, model_validator

from backend.streams import Sensor, save

router = APIRouter()


class Settings(BaseModel):
    alpha: float = Field(0.5, gt=0, le=1)
    threshold: float = Field(0.35, ge=0.1, le=1)
    deadzone: float = Field(0.2, gt=0, lt=1)

    @model_validator(mode="after")
    def check_range(self):
        if self.deadzone >= self.threshold:
            raise ValueError("Deadzone must be below threshold.")
        return self


class Sample(BaseModel):
    x: FiniteFloat
    y: FiniteFloat
    z: FiniteFloat = 0


class Head(Sensor):
    def __init__(self, config):
        super().__init__()
        self.settings = Settings(**config.get("head", {}))
        x, y = config.get("neutral", (0, 0))
        self.neutral = float(x), float(y)
        self.samples = deque(maxlen=4096)
        self.filtered = None
        self.command = None

    def reset(self):
        self.samples.clear()
        self.filtered = None
        self.command = "NONE"  # nobody knows how the head is held now
        self.publish(0, 0, 0)

    def publish(self, x, y, z):
        self.output.publish(
            {
                "command": self.command,
                "timestamp": int(time.time() * 1000),
                "debug": {"x": x, "y": y, "z": z},
            }
        )

    def recent(self):
        cutoff = time.monotonic() - 1
        while self.samples and self.samples[0][0] < cutoff:
            self.samples.popleft()
        return self.samples

    def ingest(self, msg):
        raw = msg.get("text")
        if not raw or len(raw) > 1024:
            return
        try:
            sample = Sample.model_validate_json(raw)
        except ValidationError:
            return
        self.refresh(1)
        self.recent().append((time.monotonic(), sample.x, sample.y))
        x, y = sample.x - self.neutral[0], sample.y - self.neutral[1]
        s = self.settings
        if self.filtered:
            x = s.alpha * x + (1 - s.alpha) * self.filtered[0]
            y = s.alpha * y + (1 - s.alpha) * self.filtered[1]
        self.filtered = x, y
        axes = {"RIGHT": x, "LEFT": -x, "DOWN": y, "UP": -y}
        best = max(axes, key=axes.get)
        if axes[best] > s.threshold:
            self.command = best
        elif axes.get(self.command, 0) < s.deadzone:
            self.command = None
        self.publish(x, y, sample.z)


@router.websocket("/ws/esp32/imu")
async def imu(ws: WebSocket):
    await ws.accept()
    await ws.app.state.head.receive(ws)


@router.websocket("/ws/head")
async def commands(ws: WebSocket):
    await ws.app.state.head.output.serve(ws)


@router.get("/api/head/settings")
async def settings(request: Request):
    return request.app.state.head.settings


@router.post("/api/head/settings")
async def update(request: Request, body: Settings):
    state = request.app.state
    state.head.settings = body
    save(state)
    return body


@router.post("/api/head/recenter")
async def recenter(request: Request):
    head = request.app.state.head
    samples = head.recent()
    if not samples:
        raise HTTPException(
            409, "No recent head sample. Connect the head sensor and try again."
        )
    x, y = head.neutral = tuple(
        sum(row[i] for row in samples) / len(samples) for i in (1, 2)
    )
    head.reset()
    save(request.app.state)
    return {"x": x, "y": y}
