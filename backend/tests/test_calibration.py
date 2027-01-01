import sqlite3

import cv2
import numpy as np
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
