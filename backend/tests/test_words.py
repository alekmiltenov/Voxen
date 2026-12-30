import os
import sqlite3
from collections import Counter
from datetime import UTC, datetime, timedelta
from unittest.mock import MagicMock

import pytest
from pymongo import UpdateOne

from backend import suggestions
from backend.store import Store
from backend.suggestions import Sentence, complete, rank, starters


@pytest.fixture
def store(monkeypatch, tmp_path):
    monkeypatch.setenv("VOXEN_DB", str(tmp_path / "words.db"))
    monkeypatch.setenv("MONGO_URI", "")
    db = Store()
    yield db
    db.connection.close()


class Fake:
    def predict(self, words, prefix):
        return list(
            complete(
                [("wat", 0.6), ("a", 0.2), ("i", 0.1), ("b", 0.05), ("hel", 0.05)],
                [
                    ["er", "Ġnew", "'", "Ġa", "p"],
                    [".", "x", "ll", "x", "ful"],
                    ["x", "x", "Ġgo", "x", "ly"],
                ],
            )
        )


def test_useful_before_the_model_is_ready_and_the_person_is_known(store):
    def results(text, prefix=""):
        return [s["word"] for s in rank(store, text.split(), prefix, None, 8)]

    assert {"to", "help", "water"} <= set(results("I need"))
    assert results("I need", "w")[0] == "water"
    assert "Help" in results("", "h")


def test_whole_words_and_habits(store, monkeypatch):
    monkeypatch.setattr(suggestions, "COMMON", Counter())
    monkeypatch.setattr(suggestions, "FOLLOWERS", {})

    def results(prefix=""):
        return [v["word"] for v in rank(store, ["I", "need"], prefix, Fake(), 8)]

    assert results() == ["water", "a", "I'll"]
    store.learn(["I", "need", "Tea"])
    assert results()[0] == "water"
    for _ in range(14):
        store.learn(["I", "need", "Tea"])
    assert results()[0] == "Tea"
    assert results("tE")[0] == "Tea"
    assert all(w.lower().startswith("wa") for w in results("wa"))
    db = Store()
    try:
        assert db.ngrams["i need"]["Tea"] == 15 and db.vocab["Tea"] == 15
        assert starters(db, 12)[0] == {"word": "I", "count": 15}
    finally:
        db.connection.close()


def test_a_word_used_once_is_offered_but_not_first(store):
    def after(text):
        return [v["word"] for v in rank(store, text.split(), "", None, 8)]

    before = after("My")
    store.learn(["My", "hesd", "hurts"])
    assert after("My")[0] == before[0]
    for _ in range(5):
        store.learn(["My", "Grandma", "hurts"])
    assert after("My")[0] == "Grandma"


def test_only_whole_words_are_learned():
    said = ["Call José", "on", "the", "2nd", "I’m", "fine."]
    assert Sentence(words=said).words == ["Call", "José", "on", "the", "I'm", "fine"]


def test_starters(store):
    now = datetime.now(UTC)
    store.starters = {
        "i": (3, now - timedelta(hours=2)),
        "help": (1, now),
        "old": (5, now - timedelta(days=20)),
    }
    words = [s["word"] for s in starters(store, 12)]
    assert words[:3] == ["I", "help", "old"]
    assert len({w.lower() for w in words}) == 12


def test_words_of_older_versions_count_on(store):
    now = datetime.now(UTC)
    store.starters = {"i": (3, now), "help": (3, now)}
    store.vocab = Counter({"i": 3, "help": 3})
    store.learn(["Help", "me"])
    store.learn(["I", "said", "I'm", "Maria"])
    assert {w: count for w, (count, _) in store.starters.items()} == {"i": 4, "help": 4}
    assert store.vocab["i"] == 4 and store.vocab["help"] == 4
    assert set(store.vocab) == {"i", "help", "me", "said", "i'm", "Maria"}


def test_a_file_that_cannot_be_used_does_not_stop_voxen(store, monkeypatch, tmp_path):
    damaged = tmp_path / "damaged.db"
    damaged.write_text("not a database, but maybe someone can repair it")
    store.learn(["Hello"])
    files = [damaged]
    for column in ("last_used", "count", "word"):
        files.append(tmp_path / f"no_{column}.db")
        files[-1].write_bytes((tmp_path / "words.db").read_bytes())
        with sqlite3.connect(files[-1]) as db:
            db.execute(f"UPDATE counts SET {column} = NULL")
        db.close()
    before = {path: path.read_bytes() for path in files}
    for path in (*before, tmp_path):
        monkeypatch.setenv("VOXEN_DB", str(path))
        words = Store()
        assert words.kind == "memory" and not words.vocab
        words.learn(["I", "need"])
        assert words.ngrams["i"]["need"] == 1
        if path.is_file():  # nothing holds it, so somebody can repair it
            path.rename(tmp_path / "free.db").rename(path)
        words.connection.close()
    assert all(path.read_bytes() == content for path, content in before.items())


def test_words_are_still_offered_when_new_ones_cannot_be_saved(store, tmp_path):
    store.learn(["Hello", "Maria"])
    file = tmp_path / "words.db"
    os.chmod(file, 0o400)
    words = Store()
    assert words.ngrams["hello"]["Maria"] == 1
    # The app must hear about it, because it then sends the sentence again later.
    with pytest.raises(sqlite3.OperationalError):
        words.learn(["Hello", "Maria"])
    assert words.ngrams["hello"]["Maria"] == 1
    words.connection.close()
    os.chmod(file, 0o600)
    words = Store()
    words.learn(["Hello", "Maria"])
    assert words.ngrams["hello"]["Maria"] == 2
    words.connection.close()


def test_mongo(store, monkeypatch, caplog):
    mongo = MagicMock()
    db = mongo.return_value["voxen"]
    db.__getitem__.side_effect = lambda name: getattr(db, name)
    db.ngrams.find.return_value = [{"context": "i", "next_word": "need", "count": 2}]
    monkeypatch.setattr("pymongo.MongoClient", mongo)
    monkeypatch.setenv("MONGO_URI", "fake")
    words = Store()
    assert words.kind == "mongodb"
    words.learn(["i", "need"])
    assert words.ngrams["i"]["need"] == 3
    pair = {"context": "i", "next_word": "need"}
    db.ngrams.bulk_write.assert_called_once_with(
        [UpdateOne(pair, {"$inc": {"count": 1}}, upsert=True)]
    )
    for col in (db.vocabulary, db.starter_words):
        assert "last_used" in str(col.bulk_write.call_args)
    mongo.side_effect = TimeoutError()
    fallback = Store()
    assert fallback.kind == "sqlite" and "MongoDB unavailable" in caplog.text
    fallback.connection.close()
