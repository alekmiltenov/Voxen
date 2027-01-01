"""Live gaze prediction from the local ESP32 preview stream.

Run:
    python -m eye_tracking.predict

Press q to quit.
"""

import cv2
import numpy as np

from eye_tracking.collect import PREVIEW_URL, enlarge, preview_frames, write
from eye_tracking.model import LABELS, load_model, predict

LABEL_COLORS = {
    1: (0, 140, 255),   # LEFT
    2: (255, 200, 0),   # RIGHT
    3: (0, 255, 120),   # UP
    4: (0, 80, 255),    # DOWN
    5: (180, 0, 255),   # CENTER
}


def draw(bgr: np.ndarray, label: int, confidence: float) -> np.ndarray:
    out = enlarge(bgr)
    h, w = out.shape[:2]
    color = LABEL_COLORS[label]
    write(out, f"{LABELS[label].title()} {confidence:.0%}", (12, 40), 1, color)

    bar_w = int(w * max(0.0, min(1.0, confidence)))
    cv2.rectangle(out, (0, h - 8), (bar_w, h), color, -1)
    write(out, "q: quit", (12, h - 20), 0.55, (255, 255, 255))
    return out


def main() -> None:
    model = load_model()
    try:
        for bgr in preview_frames(PREVIEW_URL):
            label, conf = predict(model, bgr)
            cv2.imshow("Voxen — predict", draw(bgr, label, conf))
            if cv2.waitKey(1) & 0xFF == ord("q"):
                break
    except KeyboardInterrupt:
        pass
    finally:
        cv2.destroyAllWindows()


if __name__ == "__main__":
    main()
