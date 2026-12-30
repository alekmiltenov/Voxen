# Eye-Tracking Gaze Model

`eye_tracking/` classifies close-up eye camera pictures into five gaze directions: `1 LEFT`, `2 RIGHT`, `3 UP`, `4 DOWN`, `5 CENTER`.

## What the model sees

Every camera picture passes through `preprocess_eye_frame` in `model.py` exactly once:

1. Convert to grayscale
2. Histogram equalization (`cv2.equalizeHist`) to normalize exposure and room lighting
3. Resize to `64 x 64`

The CNN (`EyeTrackCNN`) takes `(1, 64, 64)` pixel values in `[0, 1]` and outputs 5 class logits; `predict(model, picture)` applies softmax and returns `(label, probability)`.

- New recordings from `collect.py` are prepared once with `preprocess_eye_frame`, saved losslessly as PNG in `data/gaze.db`, and loaded as-is by `train.py`.
- The shipped `training_data.db` (2,214 frames) was recorded before `collect.py` equalized frames (pixel std 8–43 vs ~74 after equalization), so `train.py` runs `preprocess_eye_frame` on it once on load to match live input.

## Collect and train for a new person

Start the backend server first so `/ws/esp32/preview` streams the eye camera, then run from the repository root:

```bash
python -m eye_tracking.collect   # press 1-5 to save, d to undo, q to quit -> data/gaze.db
python -m eye_tracking.train     # grouped CV report + retrains eye_tracking/model.pt
python -m eye_tracking.predict   # check live predictions from the same preview stream
```

Aim for at least two separate short bursts per direction (pause a few seconds and relax between bursts) and ~80+ frames per direction. Personal recordings go to `data/gaze.db`, which `.gitignore` ignores so private eye pictures stay out of git. `train.py` combines `eye_tracking/training_data.db` with `data/gaze.db` when present.

## Measured accuracy

The shipped `training_data.db` contains 2,214 frames from one sitting (14.5 minutes, two passes through all 5 directions, 39 recording blocks split on label changes or pauses > 3 s). Because consecutive frames are captured at ~5 fps (170 exact duplicates, median consecutive pixel MAD 1.44), a random split leaks near-identical frames into validation.

To measure honestly, `train.py` uses **5-fold stratified grouped cross-validation** where whole recording blocks stay together in either training or test (never both) and every direction appears in every fold. Training uses class-weighted `CrossEntropyLoss` on logits and uneven-lighting augmentation followed by re-equalization (affine jitter, blur, and horizontal flip were tested and dropped because each reduced unseen-block accuracy).

| Evaluation | Overall | Balanced | LEFT | RIGHT | UP | DOWN | CENTER |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| New model — 5-fold grouped block CV (39 blocks, unseen) | **98.10%** | **97.74%** | 100.0% | 100.0% | 99.2% | 90.4% | 99.1% |
| New model — 2-fold pass CV (Pass 1 vs Pass 2, unseen) | **97.24%** | **96.45%** | 100.0% | 100.0% | 99.2% | 83.0% | 100.0% |
| Previous `model.pt` on the same 39 blocks *(in-sample)* | 99.86% | 99.84% | 100.0% | 100.0% | 99.2% | 100.0% | 100.0% |

*The previous `model.pt` was trained with a random 80/20 split over these same 39 blocks, so it saw near-identical frames from every test block during training.*

5-fold grouped CV confusion matrix (rows = true, cols = predicted):

```text
          LEF   RIG    UP   DOW   CEN
  LEFT    346     0     0     0     0
  RIGHT     0   460     0     0     0
  UP        0     0   381     0     3
  DOWN      0     0    20   309    13
  CENTER    0     6     0     0   676
```

## Limits

- **One person, one eye, one sitting.** The shipped numbers only reflect generalization across short pauses for the same person and camera mount. A new user or a noticeably shifted camera must collect their own frames in `data/gaze.db` and retrain.
- **DOWN is the weakest class** (90.4% on unseen blocks, 83.0% across passes): from a close front camera, looking down lowers the eyelid almost like a blink, so shifted framing or squinting can confuse DOWN with UP or CENTER.
- **No blink class.** Blinks and transitions can temporarily trigger DOWN or another direction; the backend's stability window filters brief flickers.
