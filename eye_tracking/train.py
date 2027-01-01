"""Train EyeTrackCNN with grouped cross-validation on recording blocks.

Usage:
    python -m eye_tracking.train
    python -m eye_tracking.train --shipped

Reads:  eye_tracking/training_data.db, and data/gaze.db with this person's own recordings if there are any
Saves:  data/gaze.pt with own recordings, or eye_tracking/model.pt with --shipped (weights only)
"""

import argparse
import os
import sqlite3
from collections import defaultdict
from datetime import datetime
from pathlib import Path

import cv2
import numpy as np
import torch
from torch import nn
from torch.utils.data import DataLoader, Dataset

from eye_tracking.collect import USER_DB
from eye_tracking.model import (
    IMG_H,
    IMG_W,
    LABELS,
    MODEL_PATH,
    NUM_CLASSES,
    OWN_MODEL_PATH,
    EyeTrackCNN,
    preprocess_eye_frame,
)

SHIPPED_DB = Path(__file__).with_name("training_data.db")
PAUSE_SECONDS = 3.0
N_FOLDS = 5
EPOCHS = 12
BATCH_SIZE = 64
LR = 1.5e-3
WEIGHT_DECAY = 1e-4
SEED = 42
SHIPPED_ONLY = "--shipped trains only the model that comes with Voxen. Your own recordings are not used."


def _parse_ts(ts: str | None) -> datetime | None:
    if not ts:
        return None
    try:
        return datetime.fromisoformat(ts)
    except ValueError:
        return None


def load_frames(
    db_path: Path,
    *,
    prepare: bool = False,
    pause_seconds: float = PAUSE_SECONDS,
    block_offset: int = 0,
) -> tuple[list[np.ndarray], list[int], list[int]]:
    """Load (images, 0-based labels, recording block IDs) from one SQLite DB.

    Stored pictures are loaded as-is by default so collected frames are never
    preprocessed twice. Set prepare=True only for legacy raw databases.
    """
    conn = sqlite3.connect(db_path)
    rows = conn.execute("SELECT id, label, image, ts FROM frames ORDER BY id ASC").fetchall()
    conn.close()

    images: list[np.ndarray] = []
    labels: list[int] = []
    blocks: list[int] = []
    block_id = block_offset - 1
    prev_label: int | None = None
    prev_ts: datetime | None = None
    prev_id: int | None = None

    for row_id, label, blob, ts_raw in rows:
        if label not in LABELS:
            continue
        img = cv2.imdecode(np.frombuffer(blob, np.uint8), cv2.IMREAD_GRAYSCALE)
        if img is None:
            continue
        if prepare:
            img = preprocess_eye_frame(img)
        elif img.shape != (IMG_H, IMG_W):
            img = cv2.resize(img, (IMG_W, IMG_H))

        ts = _parse_ts(ts_raw)
        new_block = prev_label is None or label != prev_label
        if not new_block:
            if ts is not None and prev_ts is not None:
                dt = (ts - prev_ts).total_seconds()
                new_block = dt > pause_seconds or dt < 0
            elif prev_id is not None and row_id != prev_id + 1:
                new_block = True

        if new_block:
            block_id += 1

        prev_label = label
        prev_ts = ts
        prev_id = row_id

        images.append(img)
        labels.append(label - 1)
        blocks.append(block_id)

    return images, labels, blocks


def load_all_data(*, include_own: bool = True) -> tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray]:
    """Load the shipped dataset plus any personal recordings in data/gaze.db.

    The last array says which pictures are personal recordings.
    """
    # training_data.db was collected before collect.py equalized frames (pixel std 8-43 vs ~74),
    # so it needs preprocess_eye_frame once; data/gaze.db stores already-prepared PNGs.
    sources: list[tuple[Path, bool]] = []
    if SHIPPED_DB.exists():
        sources.append((SHIPPED_DB, True))
    if include_own and USER_DB.exists():
        sources.append((USER_DB, False))

    all_imgs: list[np.ndarray] = []
    all_labels: list[int] = []
    all_blocks: list[int] = []
    all_own: list[bool] = []
    next_block = 0

    for db_path, needs_prepare in sources:
        imgs, lbls, blks = load_frames(db_path, prepare=needs_prepare, block_offset=next_block)
        if not imgs:
            raise SystemExit(f"There are no pictures in {db_path}. Record some first.")
        all_imgs.extend(imgs)
        all_labels.extend(lbls)
        all_blocks.extend(blks)
        all_own.extend([db_path == USER_DB] * len(imgs))
        next_block = max(blks) + 1
        print(f"Loaded {len(imgs)} frames ({len(set(blks))} blocks) from {db_path}")

    if not all_imgs:
        raise SystemExit(f"No training frames found in {SHIPPED_DB} or {USER_DB}")

    return (
        np.stack(all_imgs),
        np.array(all_labels, dtype=np.int64),
        np.array(all_blocks, dtype=np.int64),
        np.array(all_own),
    )


def make_group_folds(
    labels: np.ndarray,
    blocks: np.ndarray,
    n_folds: int = N_FOLDS,
) -> list[tuple[np.ndarray, np.ndarray]]:
    """Split whole recording blocks into k stratified folds with zero block overlap."""
    by_class: dict[int, list[tuple[int, int]]] = defaultdict(list)
    for block_id in np.unique(blocks):
        mask = blocks == block_id
        cls = int(labels[mask][0])
        by_class[cls].append((int(block_id), int(mask.sum())))

    missing = [LABELS[c + 1] for c in range(NUM_CLASSES) if len(by_class[c]) < 2]
    if missing:
        raise SystemExit(
            "Every direction needs at least 2 recordings with a pause of some seconds between them. "
            f"Record more of: {', '.join(missing)}"
        )

    k = min(n_folds, *(len(v) for v in by_class.values()))
    block_to_fold: dict[int, int] = {}
    for cls in range(NUM_CLASSES):
        # Assign largest blocks first to the fold with the fewest frames of this direction.
        ordered = sorted(by_class[cls], key=lambda item: (-item[1], item[0]))
        fold_sizes = [0] * k
        for block_id, count in ordered:
            fold = int(np.argmin(fold_sizes))
            block_to_fold[block_id] = fold
            fold_sizes[fold] += count

    fold_ids = np.array([block_to_fold[int(b)] for b in blocks], dtype=np.int64)
    return [(np.where(fold_ids != f)[0], np.where(fold_ids == f)[0]) for f in range(k)]


def make_splits(
    labels: np.ndarray,
    blocks: np.ndarray,
    own: np.ndarray,
) -> list[tuple[np.ndarray, np.ndarray]]:
    """Test only on this person's recordings if there are any, and always train on everybody else's.

    A result that mixes both would look good even if this person's eye is never recognized.
    """
    if not own.any():
        return make_group_folds(labels, blocks)
    others, mine = np.where(~own)[0], np.where(own)[0]
    folds = make_group_folds(labels[mine], blocks[mine])
    return [(np.concatenate([others, mine[train]]), mine[test]) for train, test in folds]


def augment_lighting(img: np.ndarray, rng: np.random.Generator) -> np.ndarray:
    """Simulate uneven illumination and re-equalize so output stays in the live input domain."""
    h, w = img.shape
    angle = float(rng.uniform(0.0, 2.0 * np.pi))
    strength = float(rng.uniform(0.15, 0.45))
    yy, xx = np.mgrid[-1.0:1.0:complex(h), -1.0:1.0:complex(w)]
    illum = 1.0 + strength * (np.cos(angle) * xx + np.sin(angle) * yy)
    gamma = float(rng.uniform(0.75, 1.35))
    lit = np.power(np.clip(img.astype(np.float32) / 255.0, 0.0, 1.0), gamma) * illum
    return cv2.equalizeHist(np.clip(lit * 255.0, 0.0, 255.0).astype(np.uint8))


class EyeDataset(Dataset):
    def __init__(self, imgs: np.ndarray, labels: np.ndarray, indices: np.ndarray, *, augment: bool, seed: int):
        self.imgs = imgs[indices]
        self.labels = labels[indices]
        self.augment = augment
        self.rng = np.random.default_rng(seed)

    def __len__(self) -> int:
        return len(self.labels)

    def __getitem__(self, idx: int) -> tuple[torch.Tensor, int]:
        img = self.imgs[idx]
        if self.augment and self.rng.random() < 0.7:
            img = augment_lighting(img, self.rng)
        tensor = torch.from_numpy(img).float().div(255.0).unsqueeze(0)
        return tensor, int(self.labels[idx])


def fit_model(
    imgs: np.ndarray,
    labels: np.ndarray,
    train_idx: np.ndarray,
    *,
    epochs: int = EPOCHS,
    seed: int = SEED,
) -> EyeTrackCNN:
    torch.manual_seed(seed)
    device = "cuda" if torch.cuda.is_available() else "cpu"

    ds = EyeDataset(imgs, labels, train_idx, augment=True, seed=seed)
    dl = DataLoader(ds, batch_size=BATCH_SIZE, shuffle=True, num_workers=0)

    counts = np.bincount(labels[train_idx], minlength=NUM_CLASSES).astype(np.float32)
    weights = len(train_idx) / (NUM_CLASSES * np.maximum(counts, 1.0))
    criterion = nn.CrossEntropyLoss(weight=torch.tensor(weights, device=device))

    model = EyeTrackCNN().to(device)
    optimizer = torch.optim.AdamW(model.parameters(), lr=LR, weight_decay=WEIGHT_DECAY)
    scheduler = torch.optim.lr_scheduler.CosineAnnealingLR(optimizer, T_max=epochs)

    for _ in range(epochs):
        model.train()
        for batch_x, batch_y in dl:
            batch_x, batch_y = batch_x.to(device), batch_y.to(device)
            optimizer.zero_grad()
            criterion(model(batch_x), batch_y).backward()
            optimizer.step()
        scheduler.step()

    return model.cpu().eval()


def predict_indices(model: EyeTrackCNN, imgs: np.ndarray, indices: np.ndarray) -> np.ndarray:
    ds = EyeDataset(imgs, np.zeros(len(imgs), dtype=np.int64), indices, augment=False, seed=SEED)
    dl = DataLoader(ds, batch_size=128, shuffle=False, num_workers=0)
    preds: list[np.ndarray] = []
    model.eval()
    with torch.inference_mode():
        for batch_x, _ in dl:
            preds.append(model(batch_x).argmax(dim=1).numpy())
    return np.concatenate(preds)


def evaluate_predictions(y_true: np.ndarray, y_pred: np.ndarray) -> dict:
    cm = np.zeros((NUM_CLASSES, NUM_CLASSES), dtype=np.int64)
    for t, p in zip(y_true, y_pred, strict=True):
        cm[int(t), int(p)] += 1

    totals = cm.sum(axis=1)
    per_class = {
        c + 1: float(cm[c, c] / totals[c]) if totals[c] > 0 else 0.0
        for c in range(NUM_CLASSES)
    }
    return {
        "overall": float((y_true == y_pred).mean()),
        "balanced": float(np.mean(list(per_class.values()))),
        "per_class": per_class,
        "confusion": cm,
    }


def format_report(metrics: dict) -> str:
    cm = metrics["confusion"]
    lines = [
        f"Overall accuracy : {metrics['overall'] * 100:.2f}%",
        f"Balanced accuracy: {metrics['balanced'] * 100:.2f}%",
        "",
        "Per-direction accuracy:",
    ]
    for label, name in LABELS.items():
        c = label - 1
        lines.append(f"  {name:6s}: {metrics['per_class'][label] * 100:6.2f}%  ({cm[c, c]}/{cm[c].sum()})")

    short = [LABELS[i][:3] for i in range(1, NUM_CLASSES + 1)]
    lines.append("")
    lines.append("Confusion matrix (rows = true, cols = predicted):")
    lines.append("        " + " ".join(f"{s:>5s}" for s in short))
    for c in range(NUM_CLASSES):
        row = " ".join(f"{cm[c, j]:5d}" for j in range(NUM_CLASSES))
        lines.append(f"  {LABELS[c + 1]:6s}{row}")
    return "\n".join(lines)


def train(*, shipped: bool = False) -> dict:
    notice = (
        f"No recordings of your own in {USER_DB}: this only trains the model that comes with Voxen again. "
        "Run collect first, if you want to teach it your eye."
    )
    if not shipped and not USER_DB.exists():
        raise SystemExit(f"{notice} Pass --shipped to go on.")
    if shipped:
        print(SHIPPED_ONLY if USER_DB.exists() else notice, flush=True)

    torch.set_num_threads(min(4, os.cpu_count() or 1))
    cv2.setNumThreads(1)

    imgs, labels, blocks, own = load_all_data(include_own=not shipped)
    folds = make_splits(labels, blocks, own)
    tested = own if own.any() else ~own
    print(
        f"\nTesting {len(folds)} times on {'your own ' if own.any() else ''}recordings that training has not seen...",
        flush=True,
    )

    oof_preds = np.full(len(labels), -1, dtype=np.int64)
    for fold_idx, (tr_idx, val_idx) in enumerate(folds):
        model = fit_model(imgs, labels, tr_idx, epochs=EPOCHS, seed=SEED + fold_idx)
        fold_preds = predict_indices(model, imgs, val_idx)
        oof_preds[val_idx] = fold_preds
        fold_m = evaluate_predictions(labels[val_idx], fold_preds)
        print(
            f"  fold {fold_idx + 1}/{len(folds)}  val={len(val_idx):4d}  "
            f"acc={fold_m['overall'] * 100:.2f}%  bal={fold_m['balanced'] * 100:.2f}%",
            flush=True,
        )

    metrics = evaluate_predictions(labels[tested], oof_preds[tested])
    print("\nResults on unseen recordings:")
    print(format_report(metrics), flush=True)

    print(f"\nTraining final model on all {len(labels)} frames...", flush=True)
    final_model = fit_model(imgs, labels, np.arange(len(labels)), epochs=EPOCHS, seed=SEED)
    path = OWN_MODEL_PATH if own.any() else MODEL_PATH
    torch.save(final_model.state_dict(), path)
    print(f"Saved weights to {path}.", flush=True)
    if path == MODEL_PATH and OWN_MODEL_PATH.exists():
        print(f"Voxen goes on using your own model, {OWN_MODEL_PATH}.", flush=True)
    else:
        print("Voxen uses them after its next start.", flush=True)
    if shipped:
        print(SHIPPED_ONLY if USER_DB.exists() else notice, flush=True)
    return metrics


def main(argv: list[str] | None = None) -> dict:
    parser = argparse.ArgumentParser(description="Train the gaze model.")
    parser.add_argument(
        "--shipped",
        action="store_true",
        help="train the model that comes with Voxen again",
    )
    args = parser.parse_args(argv)
    return train(shipped=args.shipped)


if __name__ == "__main__":
    main()
