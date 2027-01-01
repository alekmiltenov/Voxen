import asyncio
import sqlite3
from threading import Event

import cv2
import numpy as np
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from backend import gaze
from eye_tracking import model


def test_centres(tmp_path, monkeypatch):
    monkeypatch.setattr(model, "OWN_MODEL_PATH", tmp_path / "own.pt")
    net = model.load_model()
    path = model.MODEL_PATH.with_name("training_data.db")
    with sqlite3.connect(path.as_uri() + "?mode=ro", uri=True) as db:
        groups = []
        for label in model.LABELS:
            rows = db.execute(
                "SELECT image FROM frames WHERE label=? LIMIT 3", (label,)
            )
            groups.append(
                [
                    model.features(
                        net,
                        cv2.imdecode(np.frombuffer(image, np.uint8), cv2.IMREAD_COLOR),
                    )
                    for (image,) in rows
                ]
            )
    closed = model.features(net, np.zeros((64, 64), np.uint8))
    groups.append([closed, closed, closed])
    calibration = gaze.fit([group[:2] for group in groups])
    for name, group in zip(gaze.NAMES, groups):
        _, answer, confidence = gaze.classify(calibration, group[2])
        assert answer == name and confidence > 0.5


def test_file(tmp_path, monkeypatch):
    path = tmp_path / "calibration.json"
    monkeypatch.setattr(gaze, "FILE", path)
    path.write_text("broken")
    assert gaze.read("weights") == (None, True)
    fitted = gaze.fit([[v] for v in np.eye(6, 2048)])
    gaze.write("weights", fitted)
    assert gaze.read("other") == (None, True)
    saved, repeat = gaze.read("weights")
    assert not repeat
    np.testing.assert_allclose(saved, fitted)


def test_cancel_and_missing_camera(tmp_path, monkeypatch):
    monkeypatch.setattr(gaze, "FILE", tmp_path / "calibration.json")
    app = FastAPI()
    app.include_router(gaze.router)
    camera = app.state.camera = gaze.Camera({})
    camera.status = "ready"
    old = camera.calibration = gaze.fit([[v] for v in np.eye(6, 2048)])
    with TestClient(app) as client:
        with client.websocket_connect("/ws/calibration") as ws:
            ws.send_json("CENTER")
            assert "No picture" in ws.receive_json()["detail"]
        with client.websocket_connect("/ws/calibration") as ws:
            ws.send_json("remove")
            assert ws.receive_json()["trial"]
            assert camera.calibration is None
        assert camera.calibration is old


def test_closed_eyes_need_a_majority():
    camera = gaze.Camera({})
    seen = []
    camera.output.publish = seen.append
    for name in ("LEFT", "LEFT", "CLOSED", "CLOSED"):
        camera.smooth(int(name == "LEFT"), name, 0.9)
    assert [sample["name"] for sample in seen] == ["NONE", "LEFT", "LEFT", "CLOSED"]
    assert seen[-1]["ready"]


def test_too_few_pictures():
    async def one():
        yield np.zeros(2048)

    camera = gaze.Camera({})
    camera.vectors.items = one
    with pytest.raises(ValueError, match="10 pictures"):
        asyncio.run(gaze.step(camera, "CENTER", None))


def test_changed_camera_cannot_keep(tmp_path, monkeypatch):
    async def sample(camera, name, candidate):
        return [np.eye(6, 2048)[gaze.NAMES.index(name)]] * 10

    monkeypatch.setattr(gaze, "step", sample)
    monkeypatch.setattr(gaze, "FILE", tmp_path / "calibration.json")
    app = FastAPI()
    app.include_router(gaze.router)
    camera = app.state.camera = gaze.Camera({})
    camera.status = "ready"
    camera.weights = "test"
    old = camera.calibration = object()
    with TestClient(app) as client:
        for replacement in (object(), None):
            camera.owner = object()
            with client.websocket_connect("/ws/calibration") as ws:
                for step in gaze.STEPS * 2:
                    ws.send_json(step)
                    answer = ws.receive_json()
                assert answer["trial"]
                camera.owner = replacement
                ws.send_json("keep")
                assert "changed" in ws.receive_json()["detail"]
            assert camera.calibration is old
            assert not gaze.FILE.exists()

            gaze.FILE.write_text("saved")
            camera.owner = object()
            with client.websocket_connect("/ws/calibration") as ws:
                ws.send_json("remove")
                assert ws.receive_json()["trial"]
                camera.owner = replacement
                ws.send_json("keep")
                assert "changed" in ws.receive_json()["detail"]
            assert camera.calibration is old
            assert gaze.FILE.exists()
            gaze.FILE.unlink()


def test_model_off():
    app = FastAPI()
    app.include_router(gaze.router)
    app.state.camera = gaze.Camera({})
    app.state.camera.status = "off"
    with TestClient(app) as client, client.websocket_connect("/ws/calibration") as ws:
        assert "model" in ws.receive_json()["detail"]


def test_stop_releases_camera_before_step_finishes(monkeypatch):
    started = Event()
    stopped = Event()

    async def record(*args):
        started.set()
        try:
            await asyncio.sleep(5)
        finally:
            stopped.set()

    monkeypatch.setattr(gaze, "step", record)
    app = FastAPI()
    app.include_router(gaze.router)
    app.state.camera = gaze.Camera({})
    app.state.camera.status = "ready"
    with TestClient(app) as client, client.websocket_connect("/ws/calibration") as ws:
        ws.send_json("CENTER")
        assert started.wait(2)
        ws.close()
        assert stopped.wait(1)


def test_remove_invalid_file_without_trial(tmp_path, monkeypatch):
    path = tmp_path / "calibration.json"
    path.write_text("broken")
    monkeypatch.setattr(gaze, "FILE", path)
    app = FastAPI()
    app.include_router(gaze.router)
    camera = app.state.camera = gaze.Camera({})
    camera.status = "ready"
    camera.repeat = True
    camera.weights = "test"
    with TestClient(app) as client, client.websocket_connect("/ws/calibration") as ws:
        ws.send_json("remove")
        assert ws.receive_json() == {"kept": True}
        assert not path.exists()
        assert not camera.repeat
