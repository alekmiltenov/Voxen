"""Run python -m backend.simulate [--direction LEFT] against a local server."""

import argparse
import json
import sqlite3
import time
from itertools import cycle
from pathlib import Path
from urllib.request import ProxyHandler, build_opener

from websockets.sync.client import connect

TILTS = {
    "LEFT": (-0.6, 0),
    "RIGHT": (0.6, 0),
    "UP": (0, -0.6),
    "DOWN": (0, 0.6),
    "CENTER": (0, 0),
}


def play(url, direction):
    import cv2
    import numpy as np

    from eye_tracking.model import LABELS

    path = Path(__file__).resolve().parents[1] / "eye_tracking" / "training_data.db"
    db = sqlite3.connect(path.as_uri() + "?mode=ro", uri=True)
    try:
        frames = {
            name: cycle(
                [
                    r[0]
                    for r in db.execute(
                        "SELECT image FROM frames WHERE label=? LIMIT 30", (label,)
                    )
                ]
            )
            for label, name in LABELS.items()
        }
    finally:
        db.close()
    # The sample database has no closed eyes. Use a dark frame for this step.
    frames["CLOSED"] = cycle(
        [cv2.imencode(".jpg", np.zeros((64, 64), np.uint8))[1].tobytes()]
    )
    status = url.replace("ws", "http", 1) + "/api/calibration"
    local = build_opener(ProxyHandler({}))  # A proxy cannot reach this computer.
    sequence = (
        [direction]
        if direction
        else ["LEFT", "CENTER", "RIGHT", "CENTER", "UP", "CENTER", "DOWN", "CENTER"]
    )
    with (
        connect(url + "/ws/esp32/camera", proxy=None) as camera,
        connect(url + "/ws/esp32/imu", proxy=None) as imu,
    ):
        for name in cycle(sequence):
            x, y = TILTS[name]
            for _ in range(15):
                with local.open(status, timeout=2) as response:
                    target = json.load(response)["target"]
                camera.send(next(frames[target or name]))
                imu.send(json.dumps({"x": x, "y": y, "z": (1 - x * x - y * y) ** 0.5}))
                time.sleep(0.1)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--direction", choices=TILTS)
    parser.add_argument("--url", default="ws://127.0.0.1:8000")
    args = parser.parse_args()
    try:
        play(args.url, args.direction)
    except KeyboardInterrupt:
        pass
