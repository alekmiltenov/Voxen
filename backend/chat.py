import logging
import os
from typing import Literal

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, ConfigDict, Field

router = APIRouter()


class Message(BaseModel):
    role: Literal["user", "assistant"]
    text: str = Field(min_length=1)


class Conversation(BaseModel):
    messages: list[Message] = Field(min_length=1)


class Answer(BaseModel):
    model_config = ConfigDict(extra="forbid")
    reply: str
    suggestions: list[str]


def client():
    from groq import Groq

    return Groq(timeout=12, max_retries=0)


@router.post("/api/chat")
def chat(request: Request, body: Conversation):
    if not os.getenv("GROQ_API_KEY"):
        raise HTTPException(503, "AI chat needs a GROQ_API_KEY in .env")
    messages = [
        {
            "role": "system",
            "content": "You talk with a person who cannot speak and writes with their eyes, "
            "their head or one switch. Answer in one or two short, clear sentences. Also suggest "
            "3 or 4 different things the person might want to say to you next, each at most 6 words.",
        }
    ]
    messages.extend(
        {"role": m.role, "content": m.text[:2000]} for m in body.messages[-20:]
    )
    state = request.app.state
    try:
        if state.chat is None:
            state.chat = client()
        result = state.chat.chat.completions.create(
            model="openai/gpt-oss-20b",
            messages=messages,
            reasoning_effort="low",
            response_format={
                "type": "json_schema",
                "json_schema": {
                    "name": "answer",
                    "strict": True,
                    "schema": Answer.model_json_schema(),
                },
            },
        )
        answer = Answer.model_validate_json(result.choices[0].message.content)
        answer.suggestions = [
            " ".join(s.split()[:6]) for s in answer.suggestions if s.strip()
        ][:4] or ["Yes", "No", "Tell me more"]
        if not answer.reply.strip():
            raise ValueError("Empty chat reply")
        return answer
    except Exception:
        logging.getLogger(__name__).exception("Groq chat failed")
        raise HTTPException(
            502, "AI chat could not answer. Please try again."
        ) from None
