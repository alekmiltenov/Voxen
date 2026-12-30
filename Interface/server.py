import sys
import os
import json
import asyncio
import math
import threading
import time
from collections import deque, Counter
import cv2
import numpy as np
from datetime import datetime, timezone
from typing import Optional

from fastapi import FastAPI, WebSocket, WebSocketDisconnect, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import HTMLResponse
from pydantic import BaseModel
from pymongo import MongoClient, DESCENDING
from dotenv import load_dotenv

# ── Path setup ────────────────────────────────────────────────────────────────
_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
load_dotenv(os.path.join(_ROOT, ".env"))
sys.path.insert(0, _ROOT)
sys.path.insert(0, os.path.join(_ROOT, "Suggestion-System"))
sys.path.insert(0, os.path.join(_ROOT, "Action_Space", "actions"))
sys.path.insert(0, os.path.join(_ROOT, "Action_Space"))
sys.path.insert(0, os.path.join(_ROOT, "eye_tracking"))

from Suggestion_System import get_next_word_candidates
import re
_WORD_RE = re.compile(r"^[a-zA-Z][a-zA-Z']{1,}$")  # at least 2 chars, real word shape

_get_ai_reply = None
try:
    from ai_chat_service import get_ai_reply as _get_ai_reply
    print("[info] AI chat ready")
except Exception as _e:
    import traceback
    print(f"[warn] AI chat unavailable: {_e}")
    traceback.print_exc()

# ── Action imports (each independent) ────────────────────────────────────────
_actions: dict = {}

try:
    from calls import call_caregiver
    _actions["call"] = call_caregiver
except Exception as _e:
    print(f"[warn] 'call' unavailable: {_e}")

try:
    from emergency import emergency_alert
    _actions["emergency"] = emergency_alert
except Exception as _e:
    print(f"[warn] 'emergency' unavailable: {_e}")

try:
    from aichat import chat_with_ai
    _actions["ai_chat"] = chat_with_ai
except Exception as _e:
    print(f"[warn] 'ai_chat' unavailable: {_e}")

try:
    from lights import turn_lights_on
    _actions["lights"] = turn_lights_on
except Exception as _e:
    print(f"[warn] 'lights' unavailable: {_e}")

# ── MongoDB ───────────────────────────────────────────────────────────────────
MONGO_URI  = os.getenv("MONGO_URI", "mongodb://localhost:27017")
_mongo     = MongoClient(MONGO_URI)
_db        = _mongo["voxen"]
vocab_col  = _db["vocabulary"]   # {word, count, last_used}
ngrams_col = _db["ngrams"]       # {context, next_word, count}
starter_col = _db["starter_words"]  # {word, count, last_used} (sentence-initial words only)

vocab_col.create_index("word",   unique=True)
ngrams_col.create_index([("context", 1), ("next_word", 1)], unique=True)
starter_col.create_index("word", unique=True)

# ── In-memory caches (loaded once at startup) ─────────────────────────────────
_vocab:  set  = set()   # all confirmed words
_ngrams: dict = {}      # {context_str: {next_word: count}}

def _load_caches():
    _vocab.update(e["word"] for e in vocab_col.find({}, {"word": 1}))
    for e in ngrams_col.find({}):
        ctx = e["context"]
        _ngrams.setdefault(ctx, {})[e["next_word"]] = e["count"]

_load_caches()

# ── Ngram suggestion engine ───────────────────────────────────────────────────
NGRAM_WEIGHT = 3.0   # score units added per log(1+count) of ngram match

def _ctx_keys(context_words: list[str]) -> list[str]:
    """Return trigram key then bigram key for the given word list."""
    keys = []
    if len(context_words) >= 2:
        keys.append(f"{context_words[-2]} {context_words[-1]}")
    if len(context_words) >= 1:
        keys.append(context_words[-1])
    return keys

def _ngram_scores(context_words: list[str]) -> dict[str, float]:
    """
    Return {word: ngram_score} for every word that has been seen after
    this context.  Trigram match takes priority over bigram.
    """
    scores: dict[str, float] = {}
    for ctx in _ctx_keys(context_words):
        for word, count in _ngrams.get(ctx, {}).items():
            if word not in scores:                        # trigram wins if seen first
                scores[word] = NGRAM_WEIGHT * math.log(1 + count)
    return scores

def _context_ranked_ngrams(context_words: list[str]) -> dict[str, tuple[str, int, int]]:
    """
    Return {lower_word: (original_word, count, context_rank)}.
    context_rank: 0 for trigram match, 1 for bigram match.
    If a word appears in both, trigram version wins.
    """
    ranked: dict[str, tuple[str, int, int]] = {}
    for rank, ctx in enumerate(_ctx_keys(context_words)):
        for word, count in _ngrams.get(ctx, {}).items():
            key = word.lower()
            prev = ranked.get(key)
            if prev is None:
                ranked[key] = (word, count, rank)
                continue

            _, prev_count, prev_rank = prev
            if rank < prev_rank or (rank == prev_rank and count > prev_count):
                ranked[key] = (word, count, rank)
    return ranked

def _merge(model_candidates: list, context_words: list[str], top_k: int) -> list:
    """
    Merge model predictions with personal ngram history.

    - Model word that also has ngram history  → model_score + ngram_boost
    - Model word with no ngram history        → model_score  (unchanged)
    - Ngram word not in model top candidates  → injected with ngram_score only

    This ensures frequently-used personal words always surface even if the
    language model has never ranked them highly.
    """
    ng = _ngram_scores(context_words)
    ranked_ng = _context_ranked_ngrams(context_words)

    # Start with all model candidates, boosted where ngrams agree
    merged: dict[str, tuple[str, float]] = {}
    for word, score in model_candidates:
        key = word.lower()
        # Strongly prioritize personal context matches:
        # trigram match outranks generic LM ranking.
        context_bonus = 0.0
        if key in ranked_ng:
            _, count, rank = ranked_ng[key]
            context_bonus = (1000.0 if rank == 0 else 300.0) + math.log(1 + count)

        merged[key] = (word, score + ng.get(key, 0.0) + context_bonus)

    # Inject ngram words that didn't make the model's shortlist
    for key, ng_score in ng.items():
        if key in merged:
            continue
        if not _WORD_RE.match(key):
            continue

        word, count, rank = ranked_ng.get(key, (key, 1, 1))
        context_bonus = (1000.0 if rank == 0 else 300.0) + math.log(1 + count)
        merged[key] = (word, ng_score + context_bonus)

    return sorted(merged.values(), key=lambda x: x[1], reverse=True)[:top_k]

# ── CNN eye tracking ──────────────────────────────────────────────────────────
_cnn_lock       = threading.Lock()
_cnn_prediction = {"label": 0, "name": "NONE", "confidence": 0.0, "ready": False}
_cnn_raw_prediction = {"label": 0, "name": "NONE", "confidence": 0.0, "ready": False}
_latest_frame   = None
_ws_loop        = None
_ws_clients: set = set()   # asyncio.Queue per connected /ws/predict client

_STABLE_WINDOW_SIZE = 3
_STABLE_MIN_CONF = 0.5
_stable_hist = deque(maxlen=_STABLE_WINDOW_SIZE)
_low_conf_streak = 0
_STABLE_LOW_CONF_RESET = 3
_STABLE_STALE_MS = 300
_last_stable_update_ms = 0
_last_cnn_infer_log_ms = 0

_STABLE_WINDOW_MIN = 3
_STABLE_WINDOW_MAX = 15
_STABLE_MIN_CONF_MIN = 0.30
_STABLE_MIN_CONF_MAX = 0.95
_STABLE_LOW_CONF_RESET_MIN = 1
_STABLE_LOW_CONF_RESET_MAX = 30
_STABLE_STALE_MS_MIN = 300
_STABLE_STALE_MS_MAX = 5000

CAMERA_ROTATE = os.getenv("ESP32_CAMERA_ROTATE", "none").strip().lower()


_ESP32_TARGET_FRAME_MS = float(os.getenv("ESP32_TARGET_FRAME_MS", "70"))      # ~14 FPS
_ESP32_MIN_FRAME_MS = float(os.getenv("ESP32_MIN_FRAME_MS", str(_ESP32_TARGET_FRAME_MS)))
_ESP32_MAX_FRAME_MS = float(os.getenv("ESP32_MAX_FRAME_MS", "180"))
_ESP32_FRAME_BUDGET_MS = float(os.getenv("ESP32_FRAME_BUDGET_MS", "85"))


class _RealtimeFrameGate:
    """
    Single-slot, non-blocking real-time gate.

    Ingest never queues. It accepts one JPEG only when the CNN worker is idle and
    the adaptive frame interval has elapsed; all other frames are dropped before
    JPEG decode or tensor work can happen.
    """

    def __init__(
        self,
        min_frame_ms: float = _ESP32_MIN_FRAME_MS,
        max_frame_ms: float = _ESP32_MAX_FRAME_MS,
        budget_ms: float = _ESP32_FRAME_BUDGET_MS,
    ):
        self._cond = threading.Condition()
        self._slot: Optional[tuple[bytes, dict, int]] = None
        self._is_processing = False
        self._last_accept_s = 0.0
        self._next_accept_s = 0.0
        self._interval_s = max(0.001, min_frame_ms / 1000.0)
        self._min_interval_s = max(0.001, min_frame_ms / 1000.0)
        self._max_interval_s = max(self._min_interval_s, max_frame_ms / 1000.0)
        self._budget_ms = max(1.0, budget_ms)
        self._stats = {
            "accepted": 0,
            "dropped_busy": 0,
            "dropped_rate": 0,
            "dropped_recovering": 0,
            "bad_frames": 0,
            "processed": 0,
            "last_process_ms": 0.0,
            "adaptive_frame_ms": round(self._interval_s * 1000.0, 1),
        }

    def try_submit(self, jpeg: bytes, meta: Optional[dict], rx_ms: int) -> bool:
        now = time.perf_counter()
        with self._cond:
            if self._is_processing or self._slot is not None:
                self._stats["dropped_busy"] += 1
                return False

            if now < self._next_accept_s:
                key = "dropped_recovering" if self._next_accept_s - now > self._interval_s else "dropped_rate"
                self._stats[key] += 1
                return False

            if now - self._last_accept_s < self._interval_s:
                self._stats["dropped_rate"] += 1
                return False

            self._slot = (jpeg, dict(meta or {}), int(rx_ms))
            self._is_processing = True
            self._last_accept_s = now
            self._stats["accepted"] += 1
            self._cond.notify()
            return True

    def wait_next(self, timeout: float = 1.0):
        with self._cond:
            ok = self._cond.wait_for(lambda: self._slot is not None, timeout=timeout)
            if not ok:
                return None
            item = self._slot
            self._slot = None
            return item

    def finish(self, process_ms: Optional[float], bad_frame: bool = False):
        now = time.perf_counter()
        with self._cond:
            if bad_frame:
                self._stats["bad_frames"] += 1

            if process_ms is not None:
                self._stats["processed"] += 1
                self._stats["last_process_ms"] = round(float(process_ms), 2)

                if process_ms > self._budget_ms:
                    overload = min(process_ms / self._budget_ms, 3.0)
                    self._interval_s = min(self._max_interval_s, self._interval_s * 1.20 + 0.006 * overload)
                    self._next_accept_s = max(
                        self._next_accept_s,
                        now + min((process_ms - self._budget_ms) / 1000.0, self._max_interval_s),
                    )
                else:
                    self._interval_s = max(self._min_interval_s, self._interval_s * 0.96)

                self._stats["adaptive_frame_ms"] = round(self._interval_s * 1000.0, 1)

            self._is_processing = False
            self._cond.notify_all()

    def snapshot(self) -> dict:
        with self._cond:
            stats = dict(self._stats)
            stats["is_processing"] = bool(self._is_processing)
            stats["has_pending_frame"] = self._slot is not None
            return stats


_esp32_frames = _RealtimeFrameGate()
_esp32_camera_state = {
    "connected": False,
    "last_rx_ms": 0,
    "last_accept_ms": 0,
    "last_drop_ms": 0,
    "accepted": 0,
    "dropped": 0,
}
_esp32_state_lock = threading.Lock()


def _apply_camera_rotation(bgr: np.ndarray) -> np.ndarray:
    if CAMERA_ROTATE in ("180", "rotate180"):
        return cv2.rotate(bgr, cv2.ROTATE_180)
    if CAMERA_ROTATE in ("90", "90cw", "rotate90", "rotate90cw"):
        return cv2.rotate(bgr, cv2.ROTATE_90_CLOCKWISE)
    if CAMERA_ROTATE in ("90ccw", "rotate90ccw"):
        return cv2.rotate(bgr, cv2.ROTATE_90_COUNTERCLOCKWISE)
    return bgr

def _push_prediction(pred: dict):
    """Push latest prediction to all connected WebSocket clients (thread-safe)."""
    if _ws_loop is None:
        return

    def _put_latest(q: asyncio.Queue, payload: dict):
        while q.full():
            q.get_nowait()
        q.put_nowait(payload)

    for q in list(_ws_clients):
        try:
            _ws_loop.call_soon_threadsafe(_put_latest, q, pred)
        except Exception:
            pass


def _normalize_cnn_prediction(pred: dict) -> dict:
    """
    Compatibility normalization for gaze labels.

    Legacy outputs that still emit CLOSED are mapped to CENTER.
    Label index remains 1..5 where class 5 is CENTER.
    """
    out = dict(pred or {})
    name = str(out.get("name", "") or "").upper()
    if name == "CLOSED":
        out["name"] = "CENTER"
        if int(out.get("label", 0) or 0) == 0:
            out["label"] = 5
    return out


def _update_stable_prediction(raw_pred: dict) -> Optional[dict]:
    """
    Update smoothing window with raw predictions and return stable output.
    Rules:
      - Ignore low-confidence predictions (< _STABLE_MIN_CONF)
      - Sliding window size = 5
      - Final output by majority vote over window labels
    """
    global _low_conf_streak

    conf = float(raw_pred.get("confidence", 0.0) or 0.0)
    if conf < _STABLE_MIN_CONF:
        _low_conf_streak += 1
        if _low_conf_streak >= _STABLE_LOW_CONF_RESET:
            _stable_hist.clear()
            return {
                "label": 0,
                "name": "NONE",
                "confidence": 0.0,
                "ready": False,
                "source": raw_pred.get("source"),
                "timing": raw_pred.get("timing"),
            }
        return None

    _low_conf_streak = 0

    label = int(raw_pred.get("label", 0) or 0)
    name = str(raw_pred.get("name", "NONE"))
    _stable_hist.append({"label": label, "name": name, "confidence": conf})
    if not _stable_hist:
        return None

    counts = Counter(x["label"] for x in _stable_hist)
    majority_label, _ = counts.most_common(1)[0]

    votes = [x for x in _stable_hist if x["label"] == majority_label]
    avg_conf = sum(x["confidence"] for x in votes) / len(votes)
    stable_name = votes[-1]["name"]

    stable_pred = {
        "label": majority_label,
        "name": stable_name,
        "confidence": round(avg_conf, 3),
        "ready": True,
    }

    # carry diagnostics/source fields forward when present
    if "source" in raw_pred:
        stable_pred["source"] = raw_pred["source"]
    if "timing" in raw_pred and isinstance(raw_pred["timing"], dict):
        stable_pred["timing"] = raw_pred["timing"]

    return stable_pred


def _publish_cnn_prediction(raw_pred: dict):
    """Store raw prediction internally, expose only stabilized prediction externally."""
    global _last_stable_update_ms

    raw_pred = _normalize_cnn_prediction(raw_pred)

    stable = None
    stale_flip = None
    now_ms = int(time.time() * 1000)

    with _cnn_lock:
        _cnn_raw_prediction.update(raw_pred)
        stable = _update_stable_prediction(raw_pred)
        if stable is not None:
            _cnn_prediction.update(stable)
            _last_stable_update_ms = now_ms
        else:
            if _cnn_prediction.get("ready") and _last_stable_update_ms and (now_ms - _last_stable_update_ms) > _STABLE_STALE_MS:
                stale_flip = {
                    "label": 0,
                    "name": "NONE",
                    "confidence": 0.0,
                    "ready": False,
                    "source": raw_pred.get("source"),
                    "timing": raw_pred.get("timing"),
                }
                _cnn_prediction.update(stale_flip)
                _last_stable_update_ms = now_ms

    if stable is not None:
        _push_prediction(stable)
    elif stale_flip is not None:
        _push_prediction(stale_flip)

def _cnn_inference_loop():
    global _latest_frame
    try:
        import torch
        from eye_tracking import EyeTrackCNN, LABELS, preprocess_eye_frame
        from stream_client import frames

        model_path = os.path.join(_ROOT, "eye_tracking", "model.pt")
        if not os.path.exists(model_path):
            print("[CNN] model.pt not found — run train.py first")
            return

        device = "cuda" if torch.cuda.is_available() else "cpu"
        model  = EyeTrackCNN().to(device)
        model.load_state_dict(torch.load(model_path, map_location=device))
        model.eval()
        print(f"[CNN] model loaded ({device}), connecting to Pi stream…")

        for bgr in frames():
            _, jpg = cv2.imencode(".jpg", bgr, [cv2.IMWRITE_JPEG_QUALITY, 60])
            _latest_frame = jpg.tobytes()

            gray64 = preprocess_eye_frame(bgr)
            t = (torch.tensor(gray64 / 255.0, dtype=torch.float32)
                      .unsqueeze(0).unsqueeze(0).to(device))
            with torch.no_grad():
                probs = model(t)[0]
            idx  = probs.argmax().item()
            pred = {
                "label":      idx + 1,
                "name":       LABELS[idx + 1],
                "confidence": round(probs[idx].item(), 4),
                "ready":      True,
            }
            _publish_cnn_prediction(pred)

    except Exception as e:
        print(f"[CNN] inference thread error: {e}")


def _cnn_esp32_inference_loop():
    """CNN inference worker fed by /ws/esp32/camera through a non-queueing gate."""
    global _latest_frame, _last_cnn_infer_log_ms
    try:
        import torch
        from eye_tracking import EyeTrackCNN, LABELS, preprocess_eye_frame

        # Avoid CPU thread oversubscription; latency stability matters more than peak FPS.
        cv2.setNumThreads(1)
        torch.set_num_threads(1)
        try:
            torch.set_num_interop_threads(1)
        except RuntimeError:
            pass

        model_path = os.path.join(_ROOT, "eye_tracking", "model.pt")
        if not os.path.exists(model_path):
            print("[CNN][ESP32] model.pt not found — run train.py first")
            return

        device = "cuda" if torch.cuda.is_available() else "cpu"
        model  = EyeTrackCNN().to(device)
        model.load_state_dict(torch.load(model_path, map_location=device))
        model.eval()
        print(f"[CNN][ESP32] model loaded ({device}), waiting for /ws/esp32/camera…")

        input_np = np.empty((1, 1, 64, 64), dtype=np.float32)
        input_cpu = torch.from_numpy(input_np)
        input_dev = torch.empty((1, 1, 64, 64), dtype=torch.float32, device=device) if device == "cuda" else input_cpu

        while True:
            item = _esp32_frames.wait_next(timeout=0.2)
            if item is None:
                continue

            jpeg_bytes, meta, server_rx_ms = item
            frame_start = time.perf_counter()
            process_ms = None
            finished = False

            try:
                bgr = cv2.imdecode(np.frombuffer(jpeg_bytes, dtype=np.uint8), cv2.IMREAD_COLOR)
                if bgr is None:
                    _esp32_frames.finish(None, bad_frame=True)
                    finished = True
                    continue

                bgr = _apply_camera_rotation(bgr)

                # Reuse original ESP32 JPEG bytes for preview; no recompress on hot path.
                _latest_frame = jpeg_bytes

                gray64 = preprocess_eye_frame(bgr)
                np.multiply(gray64, 1.0 / 255.0, out=input_np[0, 0], casting="unsafe")

                infer_start = time.perf_counter()
                if device == "cuda":
                    input_dev.copy_(input_cpu, non_blocking=True)
                    if torch.cuda.is_available():
                        torch.cuda.synchronize()
                    infer_start = time.perf_counter()

                with torch.inference_mode():
                    probs = model(input_dev)[0]

                if device == "cuda":
                    torch.cuda.synchronize()

                infer_done_ms = int(time.time() * 1000)
                infer_ms = (time.perf_counter() - infer_start) * 1000.0
                process_ms = (time.perf_counter() - frame_start) * 1000.0

                now_log_ms = infer_done_ms
                if now_log_ms - _last_cnn_infer_log_ms >= 2000:
                    stats = _esp32_frames.snapshot()
                    print(
                        "[CNN][ESP32] "
                        f"frame={round(process_ms,1)}ms "
                        f"infer={round(infer_ms,1)}ms "
                        f"adaptive={stats.get('adaptive_frame_ms')}ms "
                        f"drop_busy={stats.get('dropped_busy')} "
                        f"drop_rate={stats.get('dropped_rate')}"
                    )
                    _last_cnn_infer_log_ms = now_log_ms

                idx = probs.argmax().item()
                capture_ms = None
                if isinstance(meta, dict):
                    capture_ms = meta.get("t_capture_ms") or meta.get("timestamp_ms")

                pred = {
                    "label":      idx + 1,
                    "name":       LABELS[idx + 1],
                    "confidence": round(probs[idx].item(), 4),
                    "ready":      True,
                    "source":     "esp32_camera",
                    "timing": {
                        "capture_ms": int(capture_ms) if capture_ms is not None else None,
                        "server_rx_ms": int(server_rx_ms),
                        "infer_done_ms": infer_done_ms,
                        "infer_ms": round(infer_ms, 2),
                        "frame_ms": round(process_ms, 2),
                        "gate": _esp32_frames.snapshot(),
                    },
                }
                _publish_cnn_prediction(pred)

            except Exception as frame_error:
                now_log_ms = int(time.time() * 1000)
                if now_log_ms - _last_cnn_infer_log_ms >= 2000:
                    print(f"[CNN][ESP32] frame skipped: {frame_error}")
                    _last_cnn_infer_log_ms = now_log_ms

            finally:
                if not finished:
                    _esp32_frames.finish(process_ms)

    except Exception as e:
        print(f"[CNN][ESP32] inference thread error: {e}")

#threading.Thread(target=_cnn_inference_loop, daemon=True).start()
threading.Thread(target=_cnn_esp32_inference_loop, daemon=True).start()

# ── App ───────────────────────────────────────────────────────────────────────
from contextlib import asynccontextmanager

@asynccontextmanager
async def lifespan(app):
    global _ws_loop
    _ws_loop = asyncio.get_event_loop()
    yield

app = FastAPI(title="Voxen AAC Server", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# ── Vocab: starters ───────────────────────────────────────────────────────────
_DEFAULTS = ["I", "I need", "I want", "Help", "Yes", "No", "Please", "Thank you"]

@app.get("/predict")
def get_prediction():
    with _cnn_lock:
        return dict(_cnn_prediction)


@app.get("/predict/raw")
def get_prediction_raw():
        with _cnn_lock:
                return dict(_cnn_raw_prediction)


@app.get("/debug/cnn", response_class=HTMLResponse)
def debug_cnn_page():
        return """
<!doctype html>
<html>
<head>
    <meta charset=\"utf-8\" />
    <meta name=\"viewport\" content=\"width=device-width,initial-scale=1\" />
    <title>Voxen CNN Debug</title>
    <style>
        body{font-family:Inter,Segoe UI,Arial,sans-serif;background:#0b1020;color:#e6eefc;margin:0;padding:20px}
        .grid{display:grid;grid-template-columns:1fr 1fr;gap:16px}
        .card{background:#121a33;border:1px solid #243157;border-radius:12px;padding:14px}
        .k{color:#8da2d0;font-size:12px;text-transform:uppercase;letter-spacing:.08em}
        .v{font-size:26px;font-weight:700;margin-top:6px}
        pre{white-space:pre-wrap;word-break:break-word;background:#0a1226;border-radius:10px;padding:12px;font-size:12px}
        img{width:100%;border-radius:10px;border:1px solid #2a3a66;background:#000}
        .ok{color:#5ee09b}.bad{color:#ff7b7b}
    </style>
</head>
<body>
    <h2 style=\"margin-top:0\">CNN Live Debug</h2>
    <div class=\"grid\">
        <div class=\"card\">
            <div class=\"k\">Stable (/ws/predict)</div>
            <div id=\"stableName\" class=\"v\">—</div>
            <div id=\"stableMeta\"></div>
            <pre id=\"stableJson\">{}</pre>
        </div>
        <div class=\"card\">
            <div class=\"k\">Raw (/predict/raw)</div>
            <div id=\"rawName\" class=\"v\">—</div>
            <div id=\"rawMeta\"></div>
            <pre id=\"rawJson\">{}</pre>
        </div>
    </div>

    <div class=\"card\" style=\"margin-top:16px\">
        <div class=\"k\">Camera Preview</div>
        <img src=\"/camera/stream\" alt=\"camera\" />
    </div>

    <script>
        const stableName = document.getElementById('stableName');
        const stableMeta = document.getElementById('stableMeta');
        const stableJson = document.getElementById('stableJson');
        const rawName = document.getElementById('rawName');
        const rawMeta = document.getElementById('rawMeta');
        const rawJson = document.getElementById('rawJson');

        function setMeta(el, d){
            const ready = d?.ready ? '<span class="ok">ready</span>' : '<span class="bad">not-ready</span>';
            const conf = (typeof d?.confidence === 'number') ? d.confidence.toFixed(3) : '—';
            el.innerHTML = `conf=${conf} · ${ready} · source=${d?.source ?? '—'}`;
        }

        function connectStable(){
            const proto = location.protocol === 'https:' ? 'wss' : 'ws';
            const ws = new WebSocket(`${proto}://${location.host}/ws/predict`);
            ws.onmessage = (e) => {
                const d = JSON.parse(e.data);
                stableName.textContent = d?.name ?? '—';
                setMeta(stableMeta, d);
                stableJson.textContent = JSON.stringify(d, null, 2);
            };
            ws.onclose = () => setTimeout(connectStable, 1200);
        }

        async function pollRaw(){
            try{
                const r = await fetch('/predict/raw', {cache:'no-store'});
                const d = await r.json();
                rawName.textContent = d?.name ?? '—';
                setMeta(rawMeta, d);
                rawJson.textContent = JSON.stringify(d, null, 2);
            }catch{}
        }

        connectStable();
        pollRaw();
        setInterval(pollRaw, 250);
    </script>
</body>
</html>
"""


# ── Head control (merged from control-service) ───────────────────────────────
_head_lock = threading.Lock()
_head_alpha = 0.5
_head_threshold = 0.35
_head_deadzone = 0.1
_head_filtered_x = 0.0
_head_filtered_y = 0.0
_head_filtered_z = 0.0
_head_ws_clients: set = set()
_ESP32_IMU_MIN_INTERVAL_S = 0.03
_last_head_detect_log_ms = 0


def _head_detect_command(x: float, y: float) -> Optional[str]:
    global _last_head_detect_log_ms

    threshold = _head_threshold
    deadzone = _head_deadzone
    now_ms = int(time.time() * 1000)
    if now_ms - _last_head_detect_log_ms >= 100:
        print(
            f"[HEAD DETECT] x={round(x,3)} y={round(y,3)} "
            f"threshold={round(threshold,3)} deadzone={round(deadzone,3)}"
        )
        _last_head_detect_log_ms = now_ms

    if abs(x) < deadzone and abs(y) < deadzone:
        return None

    if abs(x) > threshold:
        return "RIGHT" if x > 0 else "LEFT"

    if abs(y) > threshold:
        return "DOWN" if y > 0 else "UP"

    return None


def _head_push_command(payload: dict):
    if _ws_loop is None:
        return
    for q in list(_head_ws_clients):
        try:
            _ws_loop.call_soon_threadsafe(q.put_nowait, payload)
        except Exception:
            pass


def _head_process_sample(x: float, y: float, z: float = 0.0) -> dict:
    global _head_filtered_x, _head_filtered_y, _head_filtered_z

    with _head_lock:
        _head_filtered_x = _head_alpha * x + (1 - _head_alpha) * _head_filtered_x
        _head_filtered_y = _head_alpha * y + (1 - _head_alpha) * _head_filtered_y
        _head_filtered_z = _head_alpha * z + (1 - _head_alpha) * _head_filtered_z
        cmd = _head_detect_command(_head_filtered_x, _head_filtered_y)
        current_time_ms = int(time.time() * 1000)

    command = cmd.upper() if isinstance(cmd, str) else None

    return {
        "command": command,
        "confidence": 1.0 if command is not None else 0.0,
        "source": "head",
        "timestamp": current_time_ms,
        "debug": {
            "x": _head_filtered_x,
            "y": _head_filtered_y,
            "z": _head_filtered_z,
        },
    }


class HeadDataRequest(BaseModel):
    x: float
    y: float
    z: float = 0.0


class HeadSettingsRequest(BaseModel):
    alpha: Optional[float] = None
    threshold: Optional[float] = None
    deadzone: Optional[float] = None


class CnnStabilizationSettingsRequest(BaseModel):
    stable_window_size: Optional[int] = None
    min_confidence: Optional[float] = None
    low_conf_reset_frames: Optional[int] = None
    stale_timeout_ms: Optional[int] = None


def _get_cnn_stabilization_settings() -> dict:
    return {
        "stable_window_size": int(_STABLE_WINDOW_SIZE),
        "min_confidence": float(_STABLE_MIN_CONF),
        "low_conf_reset_frames": int(_STABLE_LOW_CONF_RESET),
        "stale_timeout_ms": int(_STABLE_STALE_MS),
    }

@app.websocket("/ws/predict")
async def predict_ws(websocket: WebSocket):
    await websocket.accept()
    q: asyncio.Queue = asyncio.Queue(maxsize=2)
    _ws_clients.add(q)
    try:
        while True:
            pred = await q.get()
            await websocket.send_json(pred)
    except WebSocketDisconnect:
        pass
    finally:
        _ws_clients.discard(q)


@app.websocket("/ws/head")
async def head_ws(websocket: WebSocket):
    await websocket.accept()
    q: asyncio.Queue = asyncio.Queue(maxsize=4)
    _head_ws_clients.add(q)
    try:
        while True:
            payload = await q.get()
            await websocket.send_json(payload)
    except WebSocketDisconnect:
        pass
    finally:
        _head_ws_clients.discard(q)


@app.websocket("/ws/esp32/imu")
async def esp32_imu_ws(websocket: WebSocket):
    await websocket.accept()
    last_process_s = 0.0

    try:
        while True:
            try:
                raw = await websocket.receive_json()
            except WebSocketDisconnect:
                break
            except (json.JSONDecodeError, TypeError, ValueError, RuntimeError):
                continue

            now_s = time.monotonic()
            if now_s - last_process_s < _ESP32_IMU_MIN_INTERVAL_S:
                continue

            if not isinstance(raw, dict):
                continue

            try:
                x = float(raw["x"])
                y = float(raw["y"])
                z = float(raw.get("z", 0.0))
            except (KeyError, TypeError, ValueError):
                continue

            if not (math.isfinite(x) and math.isfinite(y) and math.isfinite(z)):
                continue

            last_process_s = now_s
            payload = _head_process_sample(x, y, z)
            _head_push_command(payload)
    except WebSocketDisconnect:
        pass


@app.websocket("/ws/esp32/camera")
async def esp32_camera_ws(websocket: WebSocket):
    """
    ESP32 camera ingest:
      - binary message: raw JPEG bytes
      - text message: small JSON metadata for next frame (optional)
    """
    global _latest_frame
    await websocket.accept()
    pending_meta: dict = {}

    with _esp32_state_lock:
        _esp32_camera_state["connected"] = True
        _esp32_camera_state["last_rx_ms"] = int(time.time() * 1000)

    try:
        while True:
            msg = await asyncio.wait_for(websocket.receive(), timeout=10.0)
            if msg.get("type") == "websocket.disconnect":
                break

            text = msg.get("text")
            if text is not None:
                try:
                    meta = json.loads(text)
                    if isinstance(meta, dict):
                        pending_meta = meta
                except json.JSONDecodeError:
                    pass
                continue

            data = msg.get("bytes")
            if data is None:
                continue

            rx_ms = int(time.time() * 1000)
            accepted = _esp32_frames.try_submit(data, pending_meta, rx_ms)
            pending_meta = {}

            with _esp32_state_lock:
                _esp32_camera_state["last_rx_ms"] = rx_ms
                if accepted:
                    _esp32_camera_state["last_accept_ms"] = rx_ms
                    _esp32_camera_state["accepted"] += 1
                    _latest_frame = data
                else:
                    _esp32_camera_state["last_drop_ms"] = rx_ms
                    _esp32_camera_state["dropped"] += 1

    except WebSocketDisconnect:
        pass
    finally:
        with _esp32_state_lock:
            _esp32_camera_state["connected"] = False


@app.websocket("/ws/esp32/preview")
async def esp32_preview_ws(websocket: WebSocket):
    """
    ESP32 camera preview stream (for training data collection).
    
    Streams latest frame via WebSocket with low latency (no buffering).
    Clients receive raw JPEG bytes at ~30fps.
    """
    global _latest_frame
    await websocket.accept()
    
    try:
        while True:
            # Send latest frame if available
            if _latest_frame:
                await websocket.send_bytes(_latest_frame)
            # ~30fps frame rate
            await asyncio.sleep(0.033)
    except (WebSocketDisconnect, RuntimeError):
        pass


@app.post("/head/data")
def head_receive_data(body: HeadDataRequest):
    payload = _head_process_sample(body.x, body.y, body.z)
    _head_push_command(payload)

    command = payload.get("command")
    debug = payload.get("debug", {}) if isinstance(payload, dict) else {}

    return {
        "status": "ok",
        "command": command,
        "confidence": float(payload.get("confidence", 0.0) or 0.0),
        "source": payload.get("source", "head"),
        "timestamp": int(payload.get("timestamp", int(time.time() * 1000))),
        "debug": {
            "x": round(float(debug.get("x", 0.0) or 0.0), 4),
            "y": round(float(debug.get("y", 0.0) or 0.0), 4),
            "z": round(float(debug.get("z", 0.0) or 0.0), 4),
        },
    }


@app.get("/head/settings")
def head_get_settings():
    with _head_lock:
        return {
            "alpha": _head_alpha,
            "threshold": _head_threshold,
            "deadzone": _head_deadzone,
        }


@app.post("/head/settings")
def head_update_settings(body: HeadSettingsRequest):
    global _head_alpha, _head_threshold, _head_deadzone

    with _head_lock:
        if body.alpha is not None:
            _head_alpha = float(body.alpha)
        if body.threshold is not None:
            _head_threshold = max(0.1, min(1.0, float(body.threshold)))
        if body.deadzone is not None:
            _head_deadzone = max(0.01, min(0.5, float(body.deadzone)))

        if _head_deadzone >= _head_threshold:
            _head_deadzone = max(0.01, min(0.5, _head_threshold * 0.5))

        print("[HEAD SETTINGS UPDATED]", _head_threshold, _head_deadzone, _head_alpha)

        return {
            "alpha": _head_alpha,
            "threshold": _head_threshold,
            "deadzone": _head_deadzone,
        }


@app.get("/cnn/stabilization-settings")
def get_cnn_stabilization_settings():
    with _cnn_lock:
        return _get_cnn_stabilization_settings()


@app.post("/cnn/stabilization-settings")
def update_cnn_stabilization_settings(body: CnnStabilizationSettingsRequest):
    global _STABLE_WINDOW_SIZE, _STABLE_MIN_CONF, _stable_hist
    global _STABLE_LOW_CONF_RESET, _STABLE_STALE_MS, _low_conf_streak
    global _last_stable_update_ms

    with _cnn_lock:
        if body.stable_window_size is not None:
            v = int(body.stable_window_size)
            if v < _STABLE_WINDOW_MIN or v > _STABLE_WINDOW_MAX:
                raise HTTPException(
                    status_code=400,
                    detail=f"stable_window_size must be between {_STABLE_WINDOW_MIN} and {_STABLE_WINDOW_MAX}",
                )
            _STABLE_WINDOW_SIZE = v
            _stable_hist = deque(_stable_hist, maxlen=_STABLE_WINDOW_SIZE)

        if body.min_confidence is not None:
            v = float(body.min_confidence)
            if v < _STABLE_MIN_CONF_MIN or v > _STABLE_MIN_CONF_MAX:
                raise HTTPException(
                    status_code=400,
                    detail=f"min_confidence must be between {_STABLE_MIN_CONF_MIN:.2f} and {_STABLE_MIN_CONF_MAX:.2f}",
                )
            _STABLE_MIN_CONF = v

        if body.low_conf_reset_frames is not None:
            v = int(body.low_conf_reset_frames)
            if v < _STABLE_LOW_CONF_RESET_MIN or v > _STABLE_LOW_CONF_RESET_MAX:
                raise HTTPException(
                    status_code=400,
                    detail=f"low_conf_reset_frames must be between {_STABLE_LOW_CONF_RESET_MIN} and {_STABLE_LOW_CONF_RESET_MAX}",
                )
            _STABLE_LOW_CONF_RESET = v

        if body.stale_timeout_ms is not None:
            v = int(body.stale_timeout_ms)
            if v < _STABLE_STALE_MS_MIN or v > _STABLE_STALE_MS_MAX:
                raise HTTPException(
                    status_code=400,
                    detail=f"stale_timeout_ms must be between {_STABLE_STALE_MS_MIN} and {_STABLE_STALE_MS_MAX}",
                )
            _STABLE_STALE_MS = v

        # Reset transitional counters to make changes deterministic immediately.
        _low_conf_streak = 0
        _last_stable_update_ms = int(time.time() * 1000)

        return _get_cnn_stabilization_settings()

@app.get("/camera/stream")
async def camera_stream():
    from fastapi.responses import StreamingResponse
    import asyncio

    async def gen():
        while True:
            frame = _latest_frame
            if frame:
                yield (b"--frame\r\nContent-Type: image/jpeg\r\n\r\n" + frame + b"\r\n")
            await asyncio.sleep(0.02)   # lower display latency

    return StreamingResponse(gen(), media_type="multipart/x-mixed-replace; boundary=frame")

@app.get("/vocab/starters")
def get_starters(limit: int = 8):
    entries_by_count = list(
        starter_col.find({}, {"word": 1, "count": 1})
        .sort([("count", DESCENDING), ("last_used", DESCENDING)])
        .limit(limit)
    )

    # Also include recently used words to surface newly typed starters quickly.
    recent_entries = list(
        starter_col.find({}, {"word": 1, "count": 1})
        .sort("last_used", DESCENDING)
        .limit(max(limit * 3, 12))
    )

    merged = []
    seen = set()

    # Prioritize most-recent entries first so newly typed starter words show up
    # even when legacy high-frequency words already fill the top-k list.
    for e in recent_entries + entries_by_count:
        w = (e.get("word") or "").strip()
        if not w:
            continue
        key = w.lower()
        if key in seen:
            continue
        seen.add(key)
        merged.append({"word": w, "count": e.get("count", 0)})
        if len(merged) >= limit:
            break

    if merged:
        return {"starters": merged}
    return {"starters": [{"word": w, "count": 0} for w in _DEFAULTS[:limit]]}

# ── Vocab: store a completed sentence as ngrams ───────────────────────────────
class SentenceRequest(BaseModel):
    words: list[str]   # full confirmed sentence, e.g. ["I", "need", "hospital", "help"]

@app.post("/vocab/sentence")
def store_sentence(body: SentenceRequest):
    """
    Mine all unigrams, bigrams and trigrams from the confirmed sentence
    and persist them. Called once when the user speaks a complete sentence.

    Example — "I need hospital help":
      unigrams : I, need, hospital, help
      bigrams  : (I → need), (need → hospital), (hospital → help)
      trigrams : (I need → hospital), (need hospital → help)
    """
    words = [w.strip().lower() for w in body.words if w.strip()]
    if not words:
        return {"status": "ok", "stored": 0}

    now = datetime.now(timezone.utc)

    # Track sentence-initial word frequency separately for starter suggestions.
    first_word = words[0]
    starter_col.update_one(
        {"word": first_word},
        {"$inc": {"count": 1}, "$set": {"last_used": now}},
        upsert=True,
    )

    def _upsert_ngram(ctx: str, next_word: str):
        ngrams_col.update_one(
            {"context": ctx, "next_word": next_word},
            {"$inc": {"count": 1}},
            upsert=True,
        )
        _ngrams.setdefault(ctx, {})[next_word] = (
            _ngrams.get(ctx, {}).get(next_word, 0) + 1
        )

    for i, word in enumerate(words):
        # unigram
        vocab_col.update_one(
            {"word": word},
            {"$inc": {"count": 1}, "$set": {"last_used": now}},
            upsert=True,
        )
        _vocab.add(word)

        # bigram:  words[i-1] → word
        if i >= 1:
            _upsert_ngram(words[i - 1], word)

        # trigram: words[i-2] words[i-1] → word
        if i >= 2:
            _upsert_ngram(f"{words[i - 2]} {words[i - 1]}", word)

    return {"status": "ok", "stored": len(words)}

# ── Actions ───────────────────────────────────────────────────────────────────
class ActionRequest(BaseModel):
    action:  int
    payload: Optional[dict] = None

@app.post("/actions/execute")
def execute_action(body: ActionRequest):
    key = {1: "call", 2: "emergency", 3: "ai_chat", 4: "lights"}.get(body.action)
    if not key:
        raise HTTPException(status_code=400, detail="Unknown action")
    fn = _actions.get(key)
    if not fn:
        raise HTTPException(status_code=503, detail=f"Action '{key}' unavailable")
    try:
        return fn(body.payload) if body.payload else fn()
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))

# ── AI Chat ───────────────────────────────────────────────────────────────────
class ChatRequest(BaseModel):
    message: str

@app.post("/ai/chat")
def ai_chat_endpoint(body: ChatRequest):
    if not _get_ai_reply:
        raise HTTPException(status_code=503, detail="AI chat unavailable")
    if not body.message.strip():
        raise HTTPException(status_code=400, detail="Empty message")
    try:
        reply = _get_ai_reply(body.message.strip())
    except Exception as e:
        raise HTTPException(status_code=502, detail=str(e))
    return {"reply": reply}

# ── WebSocket: suggestions ────────────────────────────────────────────────────
@app.websocket("/ws/suggest")
async def suggest_ws(websocket: WebSocket):
    await websocket.accept()
    loop = asyncio.get_event_loop()

    try:
        while True:
            raw = await websocket.receive_text()

            try:
                payload = json.loads(raw)
                text    = payload.get("text", "")
                top_k   = int(payload.get("top_k", 5))
                words   = payload.get("words", [])   # confirmed words for ngram context
            except (json.JSONDecodeError, ValueError):
                text, top_k, words = raw, 5, []

            if not text.strip():
                await websocket.send_json({"suggestions": []})
                continue

            # Get model candidates (oversample for reranking)
            candidates = await loop.run_in_executor(
                None, get_next_word_candidates, _vocab or None, text, top_k * 3
            )

            # Rerank with ngram history
            reranked = _merge(candidates, [w.lower() for w in words], top_k)

            await websocket.send_json({
                "suggestions": [
                    {"word": w.strip(), "score": round(s, 4)} for w, s in reranked
                ]
            })

    except WebSocketDisconnect:
        pass
