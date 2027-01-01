from unittest.mock import MagicMock

import pytest
from fastapi.testclient import TestClient
from starlette.websockets import WebSocketDisconnect

from backend import chat, emergency, gaze, main, streams, suggestions


@pytest.fixture
def client(tmp_path, monkeypatch):
    monkeypatch.setenv("MONGO_URI", "")
    monkeypatch.setenv("VOXEN_DB", str(tmp_path / "test.db"))
    monkeypatch.setenv("VOXEN_ALLOW_LAN", "0")
    monkeypatch.setenv("GROQ_API_KEY", "")
    monkeypatch.setattr(main, "load_dotenv", lambda path: None)
    monkeypatch.setattr(main, "DATA", tmp_path)
    monkeypatch.setattr(streams, "DATA", tmp_path)
    monkeypatch.setattr(
        gaze, "load", lambda: (lambda jpeg: (1, "LEFT", 0.95, None), "test")
    )
    monkeypatch.setattr(suggestions, "LanguageModel", lambda: None)
    with TestClient(
        main.app,
        base_url="http://localhost",
        client=("127.0.0.1", 1),
        headers={"host": "localhost"},
    ) as client:
        yield client


def test_browser(client, monkeypatch):
    monkeypatch.setattr(
        emergency,
        "emergency_alert",
        lambda: {"success": False, "message": "SMS not sent"},
    )
    for headers in [
        {"origin": "null"},
        {"origin": "https://example.org"},
        {"host": "example.org"},
    ]:
        assert client.post("/api/emergency", headers=headers).status_code == 403
        with (
            pytest.raises(WebSocketDisconnect),
            client.websocket_connect("/ws/suggest", headers=headers),
        ):
            pass
    other = {"sec-fetch-site": "cross-site"}
    for dest, status in (("image", 403), ("iframe", 403), ("document", 200)):
        asked = client.get("/api/health", headers={**other, "sec-fetch-dest": dest})
        assert asked.status_code == status
    assert client.post("/api/emergency").status_code == 502
    monkeypatch.setattr(
        emergency,
        "emergency_alert",
        lambda: {"success": True, "message": "SMS delivered"},
    )
    assert client.post(
        "/api/emergency", headers={"origin": "http://localhost"}
    ).json() == {"message": "SMS delivered"}
    assert (
        client.get(
            "/api/health", headers={"origin": "http://localhost:5173"}
        ).status_code
        == 200
    )


def test_pages(tmp_path):
    (tmp_path / "index.html").write_text("Voxen")
    (tmp_path / "app.js").touch()
    pages = TestClient(main.Pages(directory=tmp_path, html=True))
    headers = pages.get("/").headers
    assert headers["cache-control"] == "no-cache"
    assert headers["content-security-policy"] == "frame-ancestors 'self'"
    again = pages.get("/", headers={"if-none-match": headers["etag"]})
    assert again.status_code == 304  # nothing is sent twice
    assert "text/javascript" in pages.get("/app.js").headers["content-type"]


@pytest.mark.parametrize(
    "ip,host,local",
    [
        ("::1", "[::1]:8000", True),
        ("::ffff:127.0.0.1", "[::ffff:127.0.0.1]", True),
        ("192.0.2.1", "192.0.2.2", False),
        ("::ffff:192.0.2.1", "localhost", False),
        ("2001:db8::1", "[2001:db8::2]", False),
    ],
)
def test_network(ip, host, local, monkeypatch):
    scope = {"client": (ip, 1), "headers": [(b"host", host.encode())]}
    monkeypatch.setenv("VOXEN_ALLOW_LAN", "0")
    for kind, path in [
        ("http", "/api/health"),
        ("http", "/ws/esp32/imu"),
        ("websocket", "/ws/esp32/preview"),
    ]:
        assert main.allowed(dict(scope, type=kind, path=path)) == local
    for path in main.SENSORS:
        sensor = dict(scope, type="websocket", path=path)
        assert main.allowed(sensor)
        board = (b"origin", b"file://")  # what the ESP32 library sends
        assert main.allowed(dict(sensor, headers=[*scope["headers"], board]))
        website = (b"origin", b"http://" + host.encode())
        assert not main.allowed(dict(sensor, headers=[*scope["headers"], website]))
    monkeypatch.setenv("VOXEN_ALLOW_LAN", "1")
    assert main.allowed(dict(scope, type="http", path="/api/health"))
    scope["headers"].append((b"origin", b"https://example.org"))
    assert not main.allowed(dict(scope, type="websocket", path="/ws/head"))


def test_chat(client, monkeypatch):
    body = {"messages": [{"role": "user", "text": "x" * 3000}] * 21}
    assert client.post("/api/chat", json=body).status_code == 503
    monkeypatch.setenv("GROQ_API_KEY", "test")
    fake = MagicMock()
    monkeypatch.setattr(chat, "client", lambda: fake)
    create = fake.chat.completions.create
    create.side_effect = TimeoutError("private")
    result = client.post("/api/chat", json=body)
    assert result.status_code == 502 and "private" not in result.text
    create.side_effect = None
    create.return_value.choices[
        0
    ].message.content = '{"reply":"Hi","suggestions":["OK","Yes","More please"]}'
    assert client.post("/api/chat", json=body).json()["reply"] == "Hi"
    create.return_value.choices[0].message.content = '{"reply":"Hi","suggestions":[]}'
    assert client.post("/api/chat", json=body).json() == {
        "reply": "Hi",
        "suggestions": ["Yes", "No", "Tell me more"],
    }
    args = create.call_args.kwargs
    assert len(args["messages"]) == 21 and len(args["messages"][-1]["content"]) == 2000
    assert args["response_format"]["json_schema"]["strict"]


def test_suggestions(client):
    assert client.post(
        "/api/vocab/sentence", json={"words": ["I", "need", "water"]}
    ).json() == {"stored": 3}
    said = client.post(
        "/api/vocab/sentence", json={"words": ["I’m", "Thank you", "7", "tea."]}
    )
    assert said.json() == {"stored": 4}
    learned = client.app.state.store.ngrams
    assert learned["thank you"]["tea"] == 1 and learned["i'm"]["Thank"] == 1
    with client.websocket_connect("/ws/suggest") as ws:
        ws.send_text("[" * 20000)
        ws.send_text("{")
        ws.send_bytes(b"bad")
        ws.send_json({"id": 7, "words": ["I", "need"], "prefix": "Wa"})
        result = ws.receive_json()
        assert result["id"] == 7 and result["suggestions"][0]["word"] == "water"


def test_head(client):
    assert client.post("/api/head/recenter").status_code == 409
    assert client.post("/api/head/settings", json={"deadzone": 0.5}).status_code == 422
    client.post("/api/head/settings", json={"alpha": 1})
    with client.websocket_connect("/ws/head") as out:
        with client.websocket_connect("/ws/esp32/imu") as imu:
            for x, y, command in [
                (0.4, -0.6, "UP"),
                (0, -0.25, "UP"),
                (0, 0, None),
                (0.6, 0, "RIGHT"),
            ]:
                imu.send_json({"x": x, "y": y})
                assert out.receive_json()["command"] == command
            assert client.post("/api/head/recenter").json()["x"] == 0.25
            assert out.receive_json()["command"] == "NONE"
            imu.send_json({"x": 0.5, "y": -0.2})
            assert out.receive_json()["command"] is None
            imu.send_json({"x": -0.5, "y": -0.2})
            assert out.receive_json()["command"] == "LEFT"
            assert out.receive_json()["command"] == "NONE"
            imu.send_json({"x": 1, "y": 0})
            assert out.receive_json()["command"] == "RIGHT"
        assert out.receive_json()["command"] == "NONE"


def test_camera(client):
    jpeg = b"\xff\xd8fake\xff\xd9"
    with client.websocket_connect("/ws/predict") as out:
        with client.websocket_connect("/ws/esp32/camera") as cam:
            for end in (b"", bytes(4)):
                cam.send_bytes(jpeg + end)
                assert out.receive_json() == gaze.NONE  # one picture is not enough
                cam.send_bytes(jpeg + end)
                assert out.receive_json()["name"] == "LEFT"
                assert out.receive_json() == gaze.NONE  # no picture for a second
            cam.send_bytes(jpeg)
            out.receive_json()
            cam.send_bytes(jpeg)
            assert out.receive_json()["ready"]
        assert out.receive_json() == gaze.NONE


def test_gaze_ends_also_when_the_limit_was_lowered_meanwhile():
    seen = []
    camera = gaze.Camera({})
    camera.output.publish = seen.append
    for confidence in (0.9, 0.9, 0.1, 0.1):
        camera.smooth(1, "LEFT", confidence)
    assert seen[-1]["name"] == "LEFT"
    camera.settings = gaze.Settings(low_conf_reset_frames=1)
    camera.smooth(1, "LEFT", 0.1)
    assert seen[-1] == gaze.NONE


def test_a_single_picture_is_no_direction():
    seen = []
    camera = gaze.Camera({})
    camera.output.publish = lambda out: seen.append(out["name"])
    for label in (4, 5, 5, 5, 4, 5, 5, 4, 4):  # a blink looks like "down"
        camera.smooth(label, {4: "DOWN", 5: "CENTER"}[label], 0.9)
    assert seen == ["NONE", "NONE", *["CENTER"] * 6, "DOWN"]


def test_reconnect(client):
    with (
        client.websocket_connect("/ws/head") as out,
        client.websocket_connect("/ws/esp32/imu") as old,
    ):
        old.send_json({"x": 1, "y": 0})
        assert out.receive_json()["command"] == "RIGHT"
        with client.websocket_connect("/ws/esp32/imu") as new:
            assert out.receive_json()["command"] == "NONE"
            new.send_json({"x": -1, "y": 0})
            assert out.receive_json()["command"] == "LEFT"
            old.close()
            new.send_json({"x": -1, "y": 0})
            assert out.receive_json()["command"] == "LEFT"
            assert client.get("/api/health").json()["head"]


def test_settings_survive_restart(client):
    client.post("/api/head/settings", json={"alpha": 0.75})
    client.post("/api/cnn/settings", json={"min_confidence": 0.8})
    with (
        client.websocket_connect("/ws/head") as out,
        client.websocket_connect("/ws/esp32/imu") as imu,
    ):
        imu.send_json({"x": 0.2, "y": -0.3})
        out.receive_json()
        assert client.post("/api/head/recenter").status_code == 200
    app = main.FastAPI(lifespan=main.lifespan)
    app.include_router(main.head.router)
    app.include_router(gaze.router)
    with TestClient(
        app, base_url="http://localhost", client=("127.0.0.1", 1)
    ) as restarted:
        assert restarted.get("/api/head/settings").json()["alpha"] == 0.75
        assert restarted.get("/api/cnn/settings").json()["min_confidence"] == 0.8
        assert app.state.head.neutral == (0.2, -0.3)


def test_a_full_disk_is_named_and_the_change_works_until_the_end(client, monkeypatch):
    blocked = streams.DATA / "file"
    blocked.write_text("")
    monkeypatch.setattr(streams, "DATA", blocked)
    answer = client.post("/api/head/settings", json={"alpha": 0.75})
    assert answer.status_code == 500 and "could not be saved" in answer.json()["detail"]
    assert client.get("/api/head/settings").json()["alpha"] == 0.75


@pytest.mark.parametrize(
    "damaged", ["", "[]", '{"head": {"alpha": 9}}', '{"neutral": 1}']
)
def test_damaged_settings_do_not_stop_the_server(client, damaged):
    (main.DATA / "settings.json").write_text(damaged)
    app = main.FastAPI(lifespan=main.lifespan)
    app.include_router(main.head.router)
    with TestClient(app) as restarted:
        assert restarted.get("/api/head/settings").json()["alpha"] == 0.5
