"""
Live prediction from Pi stream.

Run:
    python -m eye_tracking.predict

Shows live feed with predicted gaze label + confidence overlaid.
Press q to quit.
"""

import os
import cv2
from eye_tracking.stream_client import frames
from eye_tracking.model import LABELS, MODEL_PATH, load_model, predict

LABEL_COLORS = {
    1: (0,   140, 255),  # LEFT   — orange
    2: (255, 200,   0),  # RIGHT  — cyan-ish
    3: (0,   255, 120),  # UP     — green
    4: (0,    80, 255),  # DOWN   — red
    5: (180,   0, 255),  # CENTER — purple
}


def draw(bgr, label, confidence):
    out   = bgr.copy()
    h, w  = out.shape[:2]
    name  = LABELS[label]
    color = LABEL_COLORS[label]
    text  = f"{name}  {confidence*100:.1f}%"

    # big label top-left
    cv2.putText(out, text, (16, 52),
                cv2.FONT_HERSHEY_SIMPLEX, 1.4, (0, 0, 0), 5)
    cv2.putText(out, text, (16, 52),
                cv2.FONT_HERSHEY_SIMPLEX, 1.4, color, 3)

    # confidence bar at bottom
    bar_w = int(w * confidence)
    cv2.rectangle(out, (0, h - 8), (bar_w, h), color, -1)

    cv2.putText(out, "q: quit", (12, h - 16),
                cv2.FONT_HERSHEY_SIMPLEX, 0.38, (90, 90, 90), 1)
    return out


def main():
    if not os.path.exists(MODEL_PATH):
        print(f"No model found at {MODEL_PATH}. Run python -m eye_tracking.train first.")
        return

    print(f"Loaded model from {MODEL_PATH}")
    model = load_model()

    for bgr in frames():
        label, conf = predict(model, bgr)
        cv2.imshow("Voxen — predict", draw(bgr, label, conf))
        if cv2.waitKey(1) & 0xFF == ord("q"):
            break

    cv2.destroyAllWindows()


if __name__ == "__main__":
    main()
