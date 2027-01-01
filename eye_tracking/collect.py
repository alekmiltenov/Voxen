"""Collect eye-tracking training frames from the local preview stream.

Controls:
  1  LEFT
  2  RIGHT
  3  UP
  4  DOWN
  5  CENTER
  d  undo last saved sample
  q  quit

Run:
    python -m eye_tracking.collect
"""

import sqlite3
import time
from pathlib import Path

import cv2
import numpy as np
from websockets.exceptions import WebSocketException
from websockets.sync.client import connect

from eye_tracking.model import LABELS, preprocess_eye_frame

REPO_ROOT = Path(__file__).resolve().parent.parent
USER_DB = REPO_ROOT / "data" / "gaze.db"
PREVIEW_URL = "ws://127.0.0.1:8000/ws/esp32/preview"
TARGET = 80
BATCH_COMMIT_INTERVAL = 1.0
BATCH_COMMIT_SIZE = 20


def preview_frames(url: str = PREVIEW_URL):
    """Yield decoded BGR frames from the backend's ESP32 preview WebSocket."""
    while True:
        try:
            # Without the proxy of a school or company: it cannot reach this computer.
            with connect(url, max_queue=2, proxy=None) as ws:
                print(f"[preview] connected to {url}")
                is_waiting = False
                while True:
                    try:
                        message = ws.recv(timeout=1.0)
                    except TimeoutError:
                        if not is_waiting:
                            print("[preview] no picture yet. Is the headset switched on? Ctrl+C ends this.")
                        is_waiting = True
                        continue
                    is_waiting = False
                    if not isinstance(message, bytes) or not message:
                        continue
                    bgr = cv2.imdecode(np.frombuffer(message, np.uint8), cv2.IMREAD_COLOR)
                    if bgr is not None and bgr.size > 0:
                        yield bgr
        except (OSError, WebSocketException) as exc:
            print(f"[preview] cannot connect to {url}: {exc} (retry in 2s)")
            time.sleep(2)


def init_db(db_path: Path = USER_DB) -> sqlite3.Connection:
    db_path = Path(db_path)
    db_path.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(db_path)
    conn.execute("""
        CREATE TABLE IF NOT EXISTS frames (
            id    INTEGER PRIMARY KEY AUTOINCREMENT,
            label INTEGER NOT NULL,
            image BLOB    NOT NULL,
            ts    TEXT    DEFAULT (datetime('now'))
        )
    """)
    conn.commit()
    return conn


def save_frame(conn: sqlite3.Connection, label: int, gray_64: np.ndarray) -> None:
    """Encode a prepared 64x64 grayscale eye image losslessly as PNG and insert it."""
    ok, png = cv2.imencode(".png", gray_64)
    if not ok:
        raise RuntimeError("Failed to encode eye frame as PNG")
    conn.execute("INSERT INTO frames (label, image) VALUES (?, ?)", (label, png.tobytes()))


def delete_last(conn: sqlite3.Connection, since_id: int = 0) -> bool:
    cur = conn.execute(
        "DELETE FROM frames WHERE id = (SELECT MAX(id) FROM frames WHERE id > ?)",
        (since_id,),
    )
    conn.commit()
    return cur.rowcount > 0


def get_counts(conn: sqlite3.Connection, since_id: int = 0) -> dict[int, int]:
    rows = conn.execute(
        "SELECT label, COUNT(*) FROM frames WHERE id > ? GROUP BY label",
        (since_id,),
    ).fetchall()
    return {int(label): int(count) for label, count in rows}


def enlarge(bgr: np.ndarray) -> np.ndarray:
    """The camera's picture is only 176 pixels wide, too small for the text on it."""
    scale = max(1, round(640 / bgr.shape[1]))
    return cv2.resize(bgr, None, fx=scale, fy=scale, interpolation=cv2.INTER_NEAREST)


def write(picture: np.ndarray, text: str, place: tuple[int, int], size: float, color: tuple[int, int, int]) -> None:
    """With a dark edge, because the picture can be as bright as the text."""
    cv2.putText(picture, text, place, cv2.FONT_HERSHEY_SIMPLEX, size, (0, 0, 0), 5)
    cv2.putText(picture, text, place, cv2.FONT_HERSHEY_SIMPLEX, size, color, 2)


def draw(bgr: np.ndarray, cnt: dict[int, int], banner: str, banner_ts: float) -> np.ndarray:
    out = enlarge(bgr)
    h, w = out.shape[:2]
    step = max(1, (w - 16) // len(LABELS))

    for label, name in LABELS.items():
        c = cnt.get(label, 0)
        color = (0, 210, 80) if c >= TARGET else (255, 255, 255)
        write(out, f"{label} {name.title()} {c}", (12 + (label - 1) * step, h - 16), 0.55, color)

    if banner and (time.time() - banner_ts) < 1.5:
        write(out, banner, (12, 40), 1, (0, 210, 80))

    write(out, "1-5: save   d: undo   q: quit", (12, h - 48), 0.55, (255, 255, 255))
    return out


def main() -> None:
    conn = init_db(USER_DB)
    print(f"[collect] writing to {USER_DB}")
    banner = ""
    banner_ts = 0.0
    last_commit = time.time()
    pending = 0
    start_id = conn.execute("SELECT COALESCE(MAX(id), 0) FROM frames").fetchone()[0]
    cnt: dict[int, int] = {}

    try:
        for bgr in preview_frames(PREVIEW_URL):
            now = time.time()
            cv2.imshow("Voxen — collect", draw(bgr, cnt, banner, banner_ts))
            key = cv2.waitKey(1) & 0xFF

            if key == ord("q"):
                break
            if ord("1") <= key <= ord("5"):
                label = key - ord("0")
                save_frame(conn, label, preprocess_eye_frame(bgr))
                cnt[label] = cnt.get(label, 0) + 1
                pending += 1
                banner = f"saved {LABELS[label]}"
                banner_ts = now
                if pending >= BATCH_COMMIT_SIZE or (now - last_commit) >= BATCH_COMMIT_INTERVAL:
                    conn.commit()
                    pending = 0
                    last_commit = now
            elif key == ord("d"):
                deleted = delete_last(conn, start_id)
                pending = 0
                cnt = get_counts(conn, start_id)
                banner = "deleted last" if deleted else "nothing to undo"
                banner_ts = now
    except KeyboardInterrupt:
        pass
    finally:
        conn.commit()
        conn.close()
        cv2.destroyAllWindows()
        print(f"Done — {USER_DB}")


if __name__ == "__main__":
    main()
