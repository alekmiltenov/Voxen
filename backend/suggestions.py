import asyncio
import logging
import os
import re
from collections import Counter, defaultdict
from datetime import UTC, datetime

from fastapi import APIRouter, Query, Request, WebSocket
from pydantic import BaseModel, Field, ValidationError, field_validator

from backend.store import DATA, followers
from backend.streams import duplex, latest

router = APIRouter()
DEFAULTS = [
    "I",
    "I need",
    "I want",
    "Help",
    "Yes",
    "No",
    "Please",
    "Thank you",
    "Can",
    "I'm",
    "Where",
    "What",
    "How",
    "When",
    "Could",
    "My",
]
WORD = re.compile("[a-zA-Z]+(?:'[a-zA-Z]+)*")
# Shown to the language model before the person's words, so that it expects this kind of talk.
LEAD = "I need some water. Can you help me? My back hurts. Please turn on the TV. I am cold."
# What people commonly say, so that suggestions are useful before Voxen knows the person.
COMMON = Counter()
FOLLOWERS = defaultdict(Counter)
for line in (DATA.parent / "phrases" / "common.txt").read_text("utf-8").splitlines():
    COMMON.update(line.split())
    for before, word in followers(line.split()):
        FOLLOWERS[before][word] += 1


def display(word):
    if word.lower() in ("i", "i'm", "i'll", "i'd", "i've"):
        return "I" + word[1:].lower()
    return word


def valid(word):
    return WORD.fullmatch(word) and (len(word) > 1 or word.lower() in ("a", "i"))


def complete(starts, next_pieces):
    active = dict(enumerate(starts))
    for pieces in next_pieces:
        for i, (word, score) in list(active.items()):
            piece = pieces[i]
            if re.fullmatch("[a-zA-Z']+", piece):
                active[i] = word + piece, score
            else:
                del active[i]
                if valid(word):
                    yield word, score
        if not active:
            break
    # A word still continuing at the step limit is incomplete.


class LanguageModel:
    def __init__(self, name="distilgpt2"):
        os.environ.setdefault("HF_HUB_ETAG_TIMEOUT", "2")
        os.environ.setdefault("HF_HUB_DOWNLOAD_TIMEOUT", "5")
        import torch
        from transformers import AutoModelForCausalLM, AutoTokenizer

        torch.set_num_threads(4)
        for local in (True, False):
            try:
                self.tokenizer = AutoTokenizer.from_pretrained(
                    name, local_files_only=local, token=False
                )
                self.model = (
                    AutoModelForCausalLM.from_pretrained(
                        name, local_files_only=local, token=False
                    )
                    .float()
                    .eval()
                )
                break
            except OSError:
                if not local:
                    raise
        starts = {
            t[1:]: i
            for t, i in self.tokenizer.get_vocab().items()
            if t.startswith("Ġ") and WORD.fullmatch(t[1:])
        }
        self.starts, self.ids = list(starts), torch.tensor(list(starts.values()))

    def predict(self, words, prefix):
        import torch

        with torch.inference_mode():
            text = self.tokenizer.bos_token + " ".join([LEAD, *words])
            ids = self.tokenizer.encode(text, return_tensors="pt")
            out = self.model(ids, use_cache=True, logits_to_keep=1)
            chances = out.logits[0, -1][self.ids].softmax(0)
            fits = [
                i
                for i, start in enumerate(self.starts)
                if start.lower().startswith(prefix) or prefix.startswith(start.lower())
            ]
            if not fits:
                return []
            top = chances[fits].topk(min(10, len(fits)))
            best = [fits[i] for i in top.indices.tolist()]
            starts = list(zip([self.starts[i] for i in best], top.values.tolist()))

            def pieces():
                cache = out.past_key_values
                cache.batch_repeat_interleave(len(best))
                tokens = self.ids[best][:, None]
                for _ in range(4):
                    step = self.model(tokens, past_key_values=cache, use_cache=True)
                    tokens = step.logits[:, -1].argmax(-1, keepdim=True)
                    yield self.tokenizer.convert_ids_to_tokens(
                        tokens.flatten().tolist()
                    )

            return list(complete(starts, pieces()))


async def load(state):
    try:
        state.model = await asyncio.to_thread(LanguageModel)
        state.suggestions = "ready"
    except Exception:
        logging.getLogger(__name__).exception(
            "Language model unavailable. Using learned words."
        )
        state.suggestions = "off"


def starters(store, limit):
    now = datetime.now(UTC)

    def score(entry):
        _, count, last = entry
        return count**0.5 / (1 + max(0, (now - last).total_seconds()) / 86400)

    known = {}
    with store.lock:
        # Older versions stored every word in lower case. The newest spelling is shown.
        for word, (count, last) in sorted(
            store.starters.items(), key=lambda s: s[1][1]
        ):
            _, before, _ = known.get(word.lower(), ("", 0, None))
            known[word.lower()] = word, before + count, last
    results = {}
    for word, count, _ in sorted(known.values(), key=score, reverse=True) + [
        (w, 0, None) for w in DEFAULTS
    ]:
        results.setdefault(word.lower(), {"word": display(word), "count": count})
    return list(results.values())[:limit]


def rank(store, words, prefix, model, limit):
    prefix = prefix.lower()
    scores = Counter()
    names = {}

    def add(word, score):
        key = word.lower()
        if valid(word) and key.startswith(prefix):
            names[key] = display(word)
            scores[key] += score

    guesses = []
    if model is not None and (words or prefix):
        try:
            guesses = model.predict(words, prefix)
        except Exception:
            logging.getLogger(__name__).exception("Could not predict the next word.")
    for word, score in guesses:
        add(word, 0.8 * score)
    total = COMMON.total()
    for word, count in COMMON.items():
        add(word, 0.2 * count / total)
    if not words:
        for i, item in enumerate(starters(store, 32)):
            add(item["word"], 0.1 / (1 + i))
    with store.lock:
        if prefix:
            for word, count in store.vocab.items():
                add(word, 0.04 * count / (count + 3))
        # Then what follows the last word and the last two words: for everyone, then for this
        # person. The strength says how many observations the ranking so far is worth.
        for source, strengths in (
            (FOLLOWERS, (100, 25) if guesses else (5, 3)),
            (store.ngrams, (24, 12)),
        ):
            for n, strength in enumerate(strengths, 1):
                counts = source.get(" ".join(words[-n:]).lower())
                if len(words) < n or not counts:
                    continue
                total = sum(counts.values())
                for key in scores:
                    scores[key] *= strength / (strength + total)
                for word, count in counts.items():
                    add(word, count / (strength + total))
    return [
        {"word": names[key], "score": round(score, 6)}
        for key, score in scores.most_common(limit)
    ]


class Sentence(BaseModel):
    words: list[str] = Field(max_length=256)

    @field_validator("words")
    @classmethod
    def split(cls, words):
        # "I need" is one tile but two words, and a typed word can end with a full stop.
        return WORD.findall(" ".join(words).replace("’", "'"))


class Suggestion(Sentence):
    id: int | str
    prefix: str = Field("", max_length=64)
    top_k: int = Field(8, ge=1, le=32)


@router.get("/api/vocab/starters")
def get_starters(request: Request, limit: int = Query(12, ge=1, le=64)):
    return {"starters": starters(request.app.state.store, limit)}


@router.post("/api/vocab/sentence")
def sentence(request: Request, body: Sentence):
    words = [word for word in body.words if valid(word) and len(word) <= 64]
    request.app.state.store.learn(words)
    return {"stored": len(words)}


@router.websocket("/ws/suggest")
async def suggest(ws: WebSocket):
    await ws.accept()
    state = ws.app.state
    queue = asyncio.Queue(1)

    async def read():
        while True:
            msg = await ws.receive()
            if msg["type"] == "websocket.disconnect":
                return
            raw = msg.get("text")
            if raw and len(raw) <= 16384:
                try:
                    latest(queue, Suggestion.model_validate_json(raw))
                except ValidationError:
                    pass

    async def answer():
        while True:
            query = await queue.get()
            result = await asyncio.to_thread(
                rank,
                state.store,
                query.words[-32:],
                query.prefix,
                state.model,
                query.top_k,
            )
            if queue.empty():
                await ws.send_json({"id": query.id, "suggestions": result})

    await duplex(read(), answer())
