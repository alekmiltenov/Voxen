import asyncio
import json
from contextlib import suppress

from fastapi import HTTPException, WebSocketDisconnect

from backend.store import DATA


def save(state):
    path = DATA / "settings.json"
    temp = path.with_suffix(".tmp")
    settings = {
        "head": state.head.settings.model_dump(),
        "cnn": state.camera.settings.model_dump(),
        "neutral": state.head.neutral,
    }
    try:
        path.parent.mkdir(parents=True, exist_ok=True)
        temp.write_text(json.dumps(settings))
        temp.replace(path)
    except OSError:
        raise HTTPException(
            500, "This works now, but could not be saved for next time."
        ) from None


def latest(queue, item):
    if queue.full():
        queue.get_nowait()
    queue.put_nowait(item)


async def duplex(reader, writer):
    tasks = [asyncio.create_task(coro) for coro in (reader, writer)]
    try:
        await asyncio.wait(tasks, return_when=asyncio.FIRST_COMPLETED)
    finally:
        for task in tasks:
            task.cancel()
        for task in tasks:
            with suppress(asyncio.CancelledError, WebSocketDisconnect):
                await task


class Stream:
    def __init__(self):
        self.listeners = set()

    def publish(self, item):
        for queue in self.listeners:
            latest(queue, item)

    async def items(self):
        queue = asyncio.Queue(1)
        self.listeners.add(queue)
        try:
            while True:
                yield await queue.get()
        finally:
            self.listeners.remove(queue)

    async def serve(self, ws, binary=False):
        await ws.accept()

        async def watch():
            while (await ws.receive())["type"] != "websocket.disconnect":
                pass

        async def send():
            async for item in self.items():
                await (ws.send_bytes if binary else ws.send_json)(item)

        await duplex(watch(), send())


class Sensor:
    def __init__(self):
        self.output = Stream()
        self.owner = None
        self.timer = None

    @property
    def live(self):
        return self.timer is not None

    def refresh(self, seconds):
        if self.timer:
            self.timer.cancel()
        self.timer = asyncio.get_running_loop().call_later(seconds, self.lose)

    def lose(self):
        if self.timer:
            self.timer.cancel()
            self.timer = None
            self.reset()

    async def receive(self, ws):
        self.lose()
        self.owner = ws
        try:
            while self.owner is ws:
                message = await ws.receive()
                if message["type"] == "websocket.disconnect" or self.owner is not ws:
                    return
                self.ingest(message)
        except WebSocketDisconnect:
            pass
        finally:
            if self.owner is ws:
                self.owner = None
                self.lose()
