"""Run python -m backend.simulate [--direction LEFT] against a local server."""

import argparse
import json
import sqlite3
import time
from itertools import cycle
from pathlib import Path

from websockets.sync.client import connect

TILTS = {
    "LEFT": (-0.6, 0),
    "RIGHT": (0.6, 0),
    "UP": (0, -0.6),
    "DOWN": (0, 0.6),
    "CENTER": (0, 0),
}


def play(url, direction):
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
                camera.send(next(frames[name]))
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
