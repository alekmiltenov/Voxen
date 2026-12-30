import logging
import os
import sqlite3
from collections import Counter, defaultdict
from datetime import UTC, datetime
from pathlib import Path
from threading import RLock

DATA = Path(__file__).resolve().parents[1] / "data"


def followers(words):
    """Every word together with the one word and the two words before it."""
    for i, word in enumerate(words):
        for n in range(1, min(i, 2) + 1):
            yield " ".join(words[i - n : i]).lower(), word


class Store:
    def __init__(self):
        self.lock = RLock()
        self.vocab = Counter()
        self.starters = {}
        self.ngrams = defaultdict(Counter)
        self.kind = "sqlite"
        uri = os.getenv("MONGO_URI")
        if uri:
            from pymongo import MongoClient

            client = None
            try:
                client = MongoClient(
                    uri,
                    serverSelectionTimeoutMS=2000,
                    connectTimeoutMS=2000,
                    timeoutMS=2000,
                    tz_aware=True,
                )
                db = client["voxen"]
                for name in ("starter_words", "vocabulary"):
                    db[name].create_index("word", unique=True)
                db.ngrams.create_index([("context", 1), ("next_word", 1)], unique=True)
                starters = {
                    r["word"]: (r["count"], r["last_used"])
                    for r in db.starter_words.find({})
                }
                vocab = {r["word"]: r["count"] for r in db.vocabulary.find({})}
                for r in db.ngrams.find({}):
                    self.ngrams[r["context"]][r["next_word"]] = r["count"]
                self.starters = starters
                self.vocab.update(vocab)
                self.kind, self.connection, self.db = "mongodb", client, db
                return
            except Exception:  # noqa: BLE001 - avoid logging the connection URI
                if client is not None:
                    client.close()
                self.ngrams.clear()
                logging.getLogger(__name__).warning(
                    "MongoDB unavailable. Using the local SQLite file instead."
                )
        path = Path(os.getenv("VOXEN_DB") or DATA / "voxen.db")
        try:
            path.parent.mkdir(parents=True, exist_ok=True)
            self.open(path)
        except Exception:
            # Speaking matters more than remembering. The file is left as it is.
            logging.getLogger(__name__).exception(
                "Could not use %s. New words are forgotten when Voxen closes.", path
            )
            self.kind = "memory"
            if hasattr(self, "connection"):
                self.connection.close()  # so that somebody can repair the file
            self.open(":memory:")

    def open(self, path):
        self.vocab.clear()
        self.starters.clear()
        self.ngrams.clear()
        self.connection = sqlite3.connect(path, timeout=1, check_same_thread=False)
        self.connection.execute("""CREATE TABLE IF NOT EXISTS counts (
            kind TEXT, context TEXT, word TEXT, count INTEGER, last_used REAL,
            PRIMARY KEY(kind,context,word))""")
        for kind, ctx, word, count, last in self.connection.execute(
            "SELECT * FROM counts"
        ):
            if type(word) is not str or type(count) is not int:
                raise ValueError("The word file is damaged.")
            if kind == "starter_words":
                self.starters[word] = count, datetime.fromtimestamp(last, UTC)
            elif kind == "vocabulary":
                self.vocab[word] = count
            else:
                self.ngrams[ctx][word] = count

    def learn(self, words):
        if not words:
            return
        # One spelling for each word, the one older versions stored too: "I" and the first word in lower case.
        words = [
            word.lower() if i == 0 or word.split("'")[0] == "I" else word
            for i, word in enumerate(words)
        ]
        rows = Counter([("starter_words", "", words[0])])
        rows.update(("vocabulary", "", word) for word in words)
        rows.update(("ngrams", *pair) for pair in followers(words))
        with self.lock:
            now = datetime.now(UTC)
            if self.kind != "mongodb":
                with self.connection:
                    self.connection.executemany(
                        """INSERT INTO counts VALUES (?,?,?,?,?)
                        ON CONFLICT DO UPDATE SET count=count+excluded.count,last_used=excluded.last_used""",
                        [(*key, count, now.timestamp()) for key, count in rows.items()],
                    )
            else:
                from pymongo import UpdateOne

                writes = defaultdict(list)
                for (kind, ctx, word), count in rows.items():
                    key = {"context": ctx, "next_word": word} if ctx else {"word": word}
                    update = {"$inc": {"count": count}}
                    if not ctx:
                        update["$set"] = {"last_used": now}
                    writes[kind].append(UpdateOne(key, update, upsert=True))
                for kind, updates in writes.items():
                    self.db[kind].bulk_write(updates)
            first = words[0]
            self.starters[first] = self.starters.get(first, (0, None))[0] + 1, now
            self.vocab.update(words)
            for (_, ctx, word), count in rows.items():
                if ctx:
                    self.ngrams[ctx][word] += count
