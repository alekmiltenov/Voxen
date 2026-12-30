import asyncio
import json
import logging
import os
from contextlib import asynccontextmanager
from ipaddress import ip_address
from urllib.parse import urlsplit

from dotenv import load_dotenv
from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles
from starlette.datastructures import Headers

from backend import chat, emergency, gaze, head, suggestions
from backend.store import DATA, Store

ROOT = DATA.parent
SENSORS = {"/ws/esp32/imu", "/ws/esp32/camera"}


@asynccontextmanager
async def lifespan(app):
    load_dotenv(ROOT / ".env")
    os.environ.setdefault("OMP_WAIT_POLICY", "PASSIVE")
    os.environ.setdefault("OMP_NUM_THREADS", "4")
    state = app.state
    try:
        config = json.loads((DATA / "settings.json").read_text())
    except FileNotFoundError:
        config = {}
    state.head = head.Head(config)
    state.camera = gaze.Camera(config)
    state.chat = None
    state.model = None
    state.suggestions = "loading"
    state.store = Store()
    tasks = [
        asyncio.create_task(coro)
        for coro in (state.camera.run(), suggestions.load(state))
    ]
    try:
        yield
    finally:
        for task in tasks:
            task.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)
        state.head.lose()
        state.camera.lose()
        state.store.connection.close()
        if state.chat:
            state.chat.close()


def loopback(host):
    address = ip_address(host)
    return (getattr(address, "ipv4_mapped", None) or address).is_loopback


def allowed(scope):
    headers = Headers(scope=scope)
    if len(headers.getlist("host")) != 1 or len(headers.getlist("origin")) > 1:
        return False
    host = headers["host"].lower()
    sensor = scope["type"] == "websocket" and scope["path"] in SENSORS
    remote = sensor or os.getenv("VOXEN_ALLOW_LAN") == "1"
    try:
        url = urlsplit("//" + host)
        if (
            url.username is not None
            or url.path
            or url.query
            or url.fragment
            or not url.hostname
        ):
            return False
        local = url.hostname == "localhost" or loopback(url.hostname)
        if not remote and not (
            local and scope["client"] and loopback(scope["client"][0])
        ):
            return False
        if "origin" not in headers:
            return True
        origin = headers["origin"].lower()
        return origin in ("http://" + host, "https://" + host) or (
            local
            and origin
            in ("http://localhost:5173", "http://127.0.0.1:5173", "http://[::1]:5173")
        )
    except ValueError:
        return False


class Network:
    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] in ("http", "websocket") and not allowed(scope):
            if scope["type"] == "websocket":
                return await send({"type": "websocket.close", "code": 1008})
            return await JSONResponse({"detail": "Access denied."}, 403)(
                scope, receive, send
            )
        await self.app(scope, receive, send)


app = FastAPI(title="Voxen", lifespan=lifespan)
app.add_middleware(Network)
for module in (suggestions, gaze, head, chat, emergency):
    app.include_router(module.router)


@app.exception_handler(RequestValidationError)
async def invalid(request, exc):
    return JSONResponse({"detail": "Check the values and try again."}, 422)


@app.exception_handler(Exception)
async def failed(request, exc):
    logging.getLogger(__name__).exception("Request failed")
    return JSONResponse({"detail": "The server could not finish the request."}, 500)


@app.get("/api/health")
async def health(request: Request):
    state = request.app.state
    return {
        "store": state.store.kind,
        "suggestions": state.suggestions,
        "gaze": state.camera.status,
        "camera": state.camera.live,
        "head": state.head.live,
        "chat": bool(os.getenv("GROQ_API_KEY")),
        "sms": all(
            os.getenv(key)
            for key in (
                "ACCOUNT_SID",
                "AUTH_TOKEN",
                "MESSAGING_SERVICE_SID",
                "EMERGENCY_PHONE",
            )
        ),
    }


dist = ROOT / "frontend" / "dist"
if dist.is_dir():
    app.mount("/", StaticFiles(directory=dist, html=True))
