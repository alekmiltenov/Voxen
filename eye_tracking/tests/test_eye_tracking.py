"""Fast tests for eye_tracking: grouping, single preprocessing, model interface, and drawing."""

import threading
import time
from types import SimpleNamespace

import cv2
import numpy as np
import pytest
import torch
from websockets.sync.server import serve

from eye_tracking import collect, model, train
from eye_tracking import predict as live_predict


def test_group_folds_never_split_a_block_and_cover_every_direction():
    # 3 blocks per direction (15 blocks total, uneven sizes)
    labels = []
    blocks = []
    block_id = 0
    for cls in range(model.NUM_CLASSES):
        for size in (10, 5, 3):
            labels.extend([cls] * size)
            blocks.extend([block_id] * size)
            block_id += 1

    labels_arr = np.array(labels, dtype=np.int64)
    blocks_arr = np.array(blocks, dtype=np.int64)
    folds = train.make_group_folds(labels_arr, blocks_arr, n_folds=3)

    assert len(folds) == 3
    seen_val = []
    for tr_idx, val_idx in folds:
        tr_blocks = set(blocks_arr[tr_idx].tolist())
        val_blocks = set(blocks_arr[val_idx].tolist())
        assert tr_blocks.isdisjoint(val_blocks)
        assert set(labels_arr[tr_idx].tolist()) == set(range(model.NUM_CLASSES))
        assert set(labels_arr[val_idx].tolist()) == set(range(model.NUM_CLASSES))
        seen_val.extend(val_idx.tolist())

    assert sorted(seen_val) == list(range(len(labels)))


def test_a_new_person_is_tested_on_their_own_recordings_only():
    # Two blocks for each direction from the shipped recordings, then two of the new person's.
    labels = np.repeat(np.tile(np.arange(model.NUM_CLASSES), 4), 3)
    blocks = np.repeat(np.arange(4 * model.NUM_CLASSES), 3)
    own = blocks >= 2 * model.NUM_CLASSES

    splits = train.make_splits(labels, blocks, own)
    assert sorted(np.concatenate([test for _, test in splits])) == list(np.where(own)[0])
    for train_idx, test_idx in splits:
        assert set(np.where(~own)[0]) <= set(train_idx)
        assert set(blocks[train_idx]).isdisjoint(blocks[test_idx])
        assert set(labels[train_idx[own[train_idx]]]) == set(range(model.NUM_CLASSES))

    nobody = np.zeros(len(labels), dtype=bool)
    assert sum(len(test) for _, test in train.make_splits(labels, blocks, nobody)) == len(labels)


def test_the_own_model_is_used_when_there_is_one(tmp_path, monkeypatch):
    own = model.EyeTrackCNN()
    monkeypatch.setattr(model, "OWN_MODEL_PATH", tmp_path / "gaze.pt")
    shipped = model.load_model().fc2.bias
    torch.save(own.state_dict(), model.OWN_MODEL_PATH)
    assert torch.equal(model.load_model().fc2.bias, own.fc2.bias)
    assert not torch.equal(shipped, own.fc2.bias)


def test_stored_picture_is_not_prepared_twice(tmp_path, monkeypatch):
    # A low-contrast gradient would change drastically if equalizeHist ran a second time.
    raw = np.linspace(40, 90, model.IMG_H * model.IMG_W, dtype=np.uint8).reshape(model.IMG_H, model.IMG_W)
    prepared = model.preprocess_eye_frame(raw)

    db_path = tmp_path / "gaze.db"
    conn = collect.init_db(db_path)
    collect.save_frame(conn, 1, prepared)
    collect.save_frame(conn, 2, raw)
    conn.commit()
    conn.close()

    def forbid_preprocess(_frame):
        raise AssertionError("preprocess_eye_frame must not run when loading stored frames")

    monkeypatch.setattr(train, "preprocess_eye_frame", forbid_preprocess)
    imgs, labels, blocks = train.load_frames(db_path)

    assert labels == [0, 1]
    assert blocks == [0, 1]
    assert np.array_equal(imgs[0], prepared)
    assert np.array_equal(imgs[1], raw)


def test_load_frames_splits_blocks_on_pause_and_label_change(tmp_path):
    db_path = tmp_path / "blocks.db"
    conn = collect.init_db(db_path)
    _, png = cv2.imencode(".png", np.zeros((model.IMG_H, model.IMG_W), dtype=np.uint8))
    blob = png.tobytes()
    rows = [
        (1, blob, "2026-04-11 10:00:00"),
        (1, blob, "2026-04-11 10:00:01"),
        (1, blob, "2026-04-11 10:00:10"),  # > 3s pause -> new block
        (2, blob, "2026-04-11 10:00:11"),  # label change -> new block
    ]
    conn.executemany("INSERT INTO frames (label, image, ts) VALUES (?, ?, ?)", rows)
    conn.commit()
    conn.close()

    _, labels, blocks = train.load_frames(db_path)
    assert labels == [0, 0, 0, 1]
    assert blocks == [0, 0, 1, 2]


def test_without_pictures_the_shipped_model_is_not_trained_again(tmp_path, monkeypatch):
    monkeypatch.setattr(train, "USER_DB", tmp_path / "gaze.db")
    collect.init_db(train.USER_DB).close()
    with pytest.raises(SystemExit, match="no pictures in .*gaze.db") as exc_info:
        train.load_all_data()
    assert "delete" not in str(exc_info.value)


def _write_tiny_db(db_path):
    conn = collect.init_db(db_path)
    img = np.full((model.IMG_H, model.IMG_W), 120, dtype=np.uint8)
    _, png = cv2.imencode(".png", img)
    blob = png.tobytes()
    rows = []
    # Two separate recordings per direction (10 seconds apart) so grouped folds work.
    for block in range(2):
        for label in model.LABELS:
            ts = f"2026-04-11 10:{block:02d}:{label * 10:02d}"
            rows.append((label, blob, ts))
            rows.append((label, blob, ts))
    conn.executemany("INSERT INTO frames (label, image, ts) VALUES (?, ?, ?)", rows)
    conn.commit()
    conn.close()


def test_train_stops_without_own_recordings_unless_shipped_is_given(tmp_path, monkeypatch):
    monkeypatch.setattr(train, "USER_DB", tmp_path / "missing.db")
    monkeypatch.setattr(train, "MODEL_PATH", tmp_path / "model.pt")
    with pytest.raises(SystemExit) as exc_info:
        train.main([])
    message = str(exc_info.value)
    assert "No recordings of your own in" in message
    assert "Run collect first" in message
    assert "--shipped" in message
    assert not train.MODEL_PATH.exists()


@pytest.mark.parametrize("has_own", [False, True])
def test_train_with_shipped_says_at_start_and_end_what_it_does(tmp_path, monkeypatch, capsys, has_own):
    shipped_db = tmp_path / "shipped.db"
    _write_tiny_db(shipped_db)
    monkeypatch.setattr(train, "SHIPPED_DB", shipped_db)
    monkeypatch.setattr(train, "USER_DB", tmp_path / "gaze.db")
    monkeypatch.setattr(train, "MODEL_PATH", tmp_path / "model.pt")
    monkeypatch.setattr(train, "OWN_MODEL_PATH", tmp_path / "gaze.pt")
    if has_own:
        _write_tiny_db(train.USER_DB)
        train.OWN_MODEL_PATH.write_bytes(b"own")
    monkeypatch.setattr(train, "EPOCHS", 1)
    monkeypatch.setattr(train, "N_FOLDS", 2)

    train.main(["--shipped"])

    assert train.MODEL_PATH.exists()
    out = capsys.readouterr().out
    notice = train.SHIPPED_ONLY if has_own else f"No recordings of your own in {train.USER_DB}:"
    assert out.count(notice) == 2
    assert out.index(notice) < out.index("Saved weights to") < out.rindex(notice)
    assert ("Voxen goes on using your own model" in out, "Voxen uses them" in out) == (has_own, not has_own)
    assert not has_own or train.OWN_MODEL_PATH.read_bytes() == b"own"


def test_shipped_model_loads_and_predict_returns_valid_label_and_probability(tmp_path, monkeypatch):
    monkeypatch.setattr(model, "OWN_MODEL_PATH", tmp_path / "none.pt")
    assert model.MODEL_PATH.exists()
    state = torch.load(model.MODEL_PATH, map_location="cpu", weights_only=True)
    assert isinstance(state, dict) and state

    net = model.load_model()
    bgr = np.full((120, 160, 3), 80, dtype=np.uint8)
    bgr[40:80, 60:100] = 200
    label, confidence = model.predict(net, bgr)

    assert isinstance(label, int)
    assert label in model.LABELS
    assert isinstance(confidence, float)
    assert 0.0 <= confidence <= 1.0


@pytest.mark.parametrize("size", [(144, 176, 3), (64, 64, 3), (480, 640, 3)])  # headset, simulator, large
def test_the_text_on_the_picture_fits(size):
    black = np.zeros(size, dtype=np.uint8)
    counts = dict.fromkeys(model.LABELS, 100)
    for drawn in (collect.draw(black, counts, "saved CENTER", time.time()), live_predict.draw(black, 5, 0.9)):
        assert drawn.any()
        assert not drawn[:, -5:].any()


def test_collect_db_helpers_roundtrip(tmp_path):
    db_path = tmp_path / "nested" / "gaze.db"
    conn = collect.init_db(db_path)
    img = np.arange(model.IMG_H * model.IMG_W, dtype=np.uint8).reshape(model.IMG_H, model.IMG_W)

    collect.save_frame(conn, 1, img)
    collect.save_frame(conn, 5, img)
    conn.commit()
    assert collect.get_counts(conn) == {1: 1, 5: 1}

    # Stored blob must be lossless PNG.
    blob = conn.execute("SELECT image FROM frames WHERE id = 1").fetchone()[0]
    assert blob[:8] == b"\x89PNG\r\n\x1a\n"

    collect.delete_last(conn)
    assert collect.get_counts(conn) == {1: 1}
    conn.close()


def test_collect_counts_only_this_run_and_undo_keeps_earlier_days(tmp_path, monkeypatch):
    db_path = tmp_path / "gaze.db"
    conn = collect.init_db(db_path)
    img = np.full((model.IMG_H, model.IMG_W), 100, dtype=np.uint8)
    for _ in range(collect.TARGET):
        collect.save_frame(conn, 1, img)
    conn.commit()
    conn.close()

    frame = np.full((64, 64, 3), 100, dtype=np.uint8)
    keys = iter([ord("d"), ord("1"), ord("2"), ord("d"), ord("d"), ord("d"), ord("q")])
    seen_counts: list[dict[int, int]] = []

    def fake_draw(bgr, cnt, banner, banner_ts):
        seen_counts.append(dict(cnt))
        return bgr

    monkeypatch.setattr(collect, "USER_DB", db_path)
    monkeypatch.setattr(collect, "preview_frames", lambda _url: iter([frame] * 7))
    monkeypatch.setattr(collect, "draw", fake_draw)
    monkeypatch.setattr(collect.cv2, "imshow", lambda *_args: None)
    monkeypatch.setattr(collect.cv2, "destroyAllWindows", lambda: None)
    monkeypatch.setattr(collect.cv2, "waitKey", lambda _ms: next(keys))

    collect.main()

    assert seen_counts == [
        {},
        {},
        {1: 1},
        {1: 1, 2: 1},
        {1: 1},
        {},
        {},
    ]
    conn = collect.init_db(db_path)
    assert collect.get_counts(conn) == {1: collect.TARGET}
    conn.close()


def test_make_group_folds_rejects_direction_with_single_block():
    labels = np.array([0, 0, 1, 1, 2, 2, 3, 3, 4, 4])
    blocks = np.array([0, 0, 1, 1, 2, 2, 3, 3, 4, 4])
    with pytest.raises(SystemExit, match="at least 2 recordings .* LEFT, RIGHT, UP, DOWN, CENTER"):
        train.make_group_folds(labels, blocks)


def test_preview_frames_needs_no_proxy_and_ignores_text(monkeypatch):
    for name in ("HTTP_PROXY", "http_proxy"):  # of a school or company
        monkeypatch.setenv(name, "http://127.0.0.1:1")
    # Only its own sleep: the server of this test sleeps too, when it stops.
    monkeypatch.setattr(collect, "time", SimpleNamespace(sleep=lambda seconds: pytest.fail("cannot connect")))
    sample = np.full((64, 64, 3), 120, dtype=np.uint8)
    ok, encoded = cv2.imencode(".jpg", sample)
    assert ok
    jpeg_bytes = encoded.tobytes()

    def handler(ws):
        ws.send("ignored text")
        ws.send(jpeg_bytes)

    with serve(handler, "127.0.0.1", 0) as server:
        port = server.socket.getsockname()[1]
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            gen = collect.preview_frames(f"ws://127.0.0.1:{port}")
            bgr = next(gen)
            gen.close()
        finally:
            server.shutdown()
            thread.join(timeout=2)

    assert bgr.shape == (64, 64, 3)
    assert bgr.dtype == np.uint8


def test_collect_ends_quietly_on_ctrl_c_and_saves_recorded_pictures(tmp_path, monkeypatch):
    db_path = tmp_path / "gaze.db"
    frame = np.full((64, 64, 3), 100, dtype=np.uint8)

    def interrupted_frames(_url):
        yield frame
        raise KeyboardInterrupt

    monkeypatch.setattr(collect, "USER_DB", db_path)
    monkeypatch.setattr(collect, "preview_frames", interrupted_frames)
    monkeypatch.setattr(collect.cv2, "imshow", lambda *_args: None)
    monkeypatch.setattr(collect.cv2, "destroyAllWindows", lambda: None)
    monkeypatch.setattr(collect.cv2, "waitKey", lambda _ms: ord("1"))

    collect.main()

    conn = collect.init_db(db_path)
    assert collect.get_counts(conn) == {1: 1}
    conn.close()


def test_predict_ends_quietly_on_ctrl_c(monkeypatch):
    closed = []

    def interrupted_frames(_url):
        raise KeyboardInterrupt
        yield  # pragma: no cover

    monkeypatch.setattr(live_predict, "load_model", lambda: model.EyeTrackCNN().eval())
    monkeypatch.setattr(live_predict, "preview_frames", interrupted_frames)
    monkeypatch.setattr(live_predict.cv2, "destroyAllWindows", lambda: closed.append(True))

    live_predict.main()

    assert closed == [True]
