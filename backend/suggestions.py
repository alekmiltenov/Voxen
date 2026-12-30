import asyncio
import logging
import os
import re
from collections import Counter
from datetime import UTC, datetime

from fastapi import APIRouter, Query, Request, WebSocket
from pydantic import BaseModel, Field, ValidationError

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
COMMON = """a about after again all also am an and any are as ask at away back be because been
before better big bring but by call can change come could day did do does don't down drink
eat feel find for from get give go good had has have he help her here him his home how
I if in into is it just know last let like little look make me more my need new no not
now of on one only open or other out over pain people please put really right say see she
so some something still take tell thank that the their them then there they this time to
today too turn up use very want was water way we well were what when where which who why
will with would yes you your""".strip().split()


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
        self.starts = {
            i: t[1:]
            for t, i in self.tokenizer.get_vocab().items()
            if t.startswith("Ġ") and WORD.fullmatch(t[1:])
        }

    def predict(self, words, prefix):
        import torch

        with torch.inference_mode():
            ids = self.tokenizer.encode(" ".join(words) or ".", return_tensors="pt")[
                :, -64:
            ]
            out = self.model(ids, use_cache=True, logits_to_keep=1)
            logits = out.logits[0, -1]
            if prefix:
                allowed = [
                    i
                    for i, w in self.starts.items()
                    if w.lower().startswith(prefix) or prefix.startswith(w.lower())
                ]
                if not allowed:
                    return []
                indices = torch.tensor(allowed)
                best = indices[logits[indices].topk(min(10, len(indices))).indices]
            else:
                best = torch.tensor(
                    [i for i in logits.topk(100).indices.tolist() if i in self.starts][
                        :10
                    ],
                    dtype=torch.long,
                )
            if not len(best):
                return []
            starts = list(
                zip(
                    [self.starts[i] for i in best.tolist()],
                    logits[best].softmax(0).tolist(),
                )
            )

            def pieces():
                cache = out.past_key_values
                cache.batch_repeat_interleave(len(best))
                tokens = best[:, None]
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
        count, last = entry[1]
        return count**0.5 / (1 + max(0, (now - last).total_seconds()) / 86400)

    with store.lock:
        items = sorted(store.starters.items(), key=score, reverse=True)
    results = {}
    for word, (count, _) in items + [(w, (0, None)) for w in DEFAULTS]:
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

    if model is not None and (words or prefix):
        try:
            for word, score in model.predict(words, prefix):
                add(word, score)
        except Exception:
            logging.getLogger(__name__).exception("Could not predict the next word.")
    if prefix and model is not None:
        for i, word in enumerate(COMMON):
            add(word, 0.01 / (1 + i / 100))
    if not words or model is None:
        for i, item in enumerate(starters(store, 32)):
            add(item["word"], 0.1 / (1 + i))
    with store.lock:
        if prefix or model is None:
            for word, count in store.vocab.items():
                add(word, 0.04 * count / (count + 3))
        # Treat the broader distribution as prior observations for each narrower context.
        for n, prior in [(1, 24), (2, 12)]:
            if len(words) < n:
                break
            context = " ".join(words[-n:]).lower()
            counts = store.ngrams.get(context, {})
            total = sum(counts.values())
            for key in scores:
                scores[key] *= prior / (prior + total)
            for word, count in counts.items():
                add(word, count / (prior + total))
    return [
        {"word": names[key], "score": round(score, 6)}
        for key, score in scores.most_common(limit)
    ]


class Sentence(BaseModel):
    words: list[str] = Field(max_length=256)


class Suggestion(Sentence):
    id: int | str
    prefix: str = Field("", max_length=64)
    top_k: int = Field(8, ge=1, le=32)


@router.get("/api/vocab/starters")
def get_starters(request: Request, limit: int = Query(12, ge=1, le=64)):
    return {"starters": starters(request.app.state.store, limit)}


@router.post("/api/vocab/sentence")
def sentence(request: Request, body: Sentence):
    words = [
        word.strip() for word in body.words if valid(word.strip()) and len(word) <= 64
    ]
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
