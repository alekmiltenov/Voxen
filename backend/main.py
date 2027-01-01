import asyncio
import json
import logging
import mimetypes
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
VITE = {"http://localhost:5173", "http://127.0.0.1:5173", "http://[::1]:5173"}


@asynccontextmanager
async def lifespan(app):
    load_dotenv(ROOT / ".env")
    os.environ.setdefault("OMP_WAIT_POLICY", "PASSIVE")
    os.environ.setdefault("OMP_NUM_THREADS", "4")
    state = app.state
    state.head, state.camera = head.Head({}), gaze.Camera({})
    saved = DATA / "settings.json"
    if saved.exists():
        try:
            config = json.loads(saved.read_text())
            state.head, state.camera = head.Head(config), gaze.Camera(config)
        except Exception:  # A damaged file must not keep a person from speaking.
            logging.getLogger(__name__).exception(
                "Could not read data/settings.json. Using the default settings."
            )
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
    """Sensors may connect from the network, everything else only from Voxen's own pages."""
    headers = Headers(scope=scope)
    origin = headers.get("origin", "").lower()
    if scope["type"] == "websocket" and scope["path"] in SENSORS:
        # The ESP32 library calls itself file://. A website always sends its own address.
        return origin in ("", "file://")
    if (
        headers.get("sec-fetch-site") == "cross-site"
        and headers.get("sec-fetch-dest") != "document"
    ):
        # A picture or a frame on another website sends no Origin. A link may still open Voxen.
        return False
    host = headers.get("host", "").lower()
    try:
        name = urlsplit("//" + host).hostname or ""
        # Any other name raises ValueError. A website can point its own name at this computer.
        local = name == "localhost" or loopback(name)
        here = local and loopback(scope["client"][0])
    except (TypeError, ValueError):
        return False
    if not here and os.getenv("VOXEN_ALLOW_LAN") != "1":
        return False
    return origin in ("", "http://" + host, "https://" + host) or (
        local and origin in VITE
    )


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


# Some Windows programs register .js as plain text, and then the browser would not run the app.
mimetypes.add_type("text/javascript", ".js")


class Pages(StaticFiles):
    def file_response(self, *args, **kwargs):
        response = super().file_response(*args, **kwargs)
        # After an update nobody should see the old app, and no other website may put Voxen into a frame.
        response.headers["Cache-Control"] = "no-cache"
        response.headers["Content-Security-Policy"] = "frame-ancestors 'self'"
        return response


dist = ROOT / "frontend" / "dist"
if dist.is_dir():
    app.mount("/", Pages(directory=dist, html=True))
