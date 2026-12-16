"""
Request/response models. JSON uses camelCase to match packages/shared/src/index.ts;
keep the limits and messages below in step with CAPTURE_LIMITS / validateCaptureDraft.
"""

from __future__ import annotations

from datetime import datetime
from typing import Literal, Optional
from urllib.parse import urlparse
from uuid import UUID

from pydantic import BaseModel, ConfigDict, field_validator
from pydantic.alias_generators import to_camel

TITLE_MAX = 300
URL_MAX = 2048
EXCERPT_MAX = 50_000
NOTE_MAX = 5_000
TAGS_MAX = 20
TAG_MAX = 40
SITE_NAME_MAX = 300
QUESTION_MAX = 4_000
HISTORY_MAX = 12
TURN_MAX = 20_000

CaptureType = Literal["selection", "page"]
CaptureStatus = Literal["pending", "indexed", "failed"]


class ApiModel(BaseModel):
    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True)


# ── Captures ────────────────────────────────

class CreateCaptureRequest(ApiModel):
    workspace_id: UUID
    title: str
    url: str
    excerpt: str = ""
    note: Optional[str] = None
    tags: list[str] = []
    site_name: Optional[str] = None
    capture_type: CaptureType = "selection"
    captured_at: datetime

    @field_validator("title")
    @classmethod
    def _title(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("Add a title.")
        if len(value) > TITLE_MAX:
            raise ValueError(f"Keep the title under {TITLE_MAX} characters.")
        return value

    @field_validator("url")
    @classmethod
    def _url(cls, value: str) -> str:
        value = value.strip()
        parsed = urlparse(value)
        if parsed.scheme not in ("http", "https") or not parsed.netloc:
            raise ValueError("Use a valid http(s) URL.")
        if len(value) > URL_MAX:
            raise ValueError(f"URLs are limited to {URL_MAX} characters.")
        return value

    @field_validator("excerpt")
    @classmethod
    def _excerpt(cls, value: str) -> str:
        value = value.strip()
        if len(value) > EXCERPT_MAX:
            raise ValueError(f"Captured text is limited to {EXCERPT_MAX:,} characters.")
        return value

    @field_validator("note")
    @classmethod
    def _note(cls, value: Optional[str]) -> Optional[str]:
        value = (value or "").strip()
        if len(value) > NOTE_MAX:
            raise ValueError(f"Keep the note under {NOTE_MAX:,} characters.")
        return value or None

    @field_validator("site_name")
    @classmethod
    def _site_name(cls, value: Optional[str]) -> Optional[str]:
        # Read from page metadata, not typed by the user: trim rather than reject.
        return (value or "").strip()[:SITE_NAME_MAX].strip() or None

    @field_validator("tags")
    @classmethod
    def _tags(cls, value: list[str]) -> list[str]:
        tags = [tag.strip() for tag in value if tag.strip()]
        seen: list[str] = []
        for tag in tags:
            if len(tag) > TAG_MAX:
                raise ValueError(f"Tags are limited to {TAG_MAX} characters.")
            key = tag.lower()
            if key in seen:
                raise ValueError(f'Duplicate tag: "{key}".')
            seen.append(key)
        if len(seen) > TAGS_MAX:
            raise ValueError(f"Use at most {TAGS_MAX} tags.")
        return seen


class Capture(ApiModel):
    id: UUID
    workspace_id: UUID
    title: str
    url: str
    excerpt: str
    note: Optional[str]
    tags: list[str]
    site_name: Optional[str]
    capture_type: CaptureType
    captured_at: datetime
    created_at: datetime
    status: CaptureStatus


class CreateCaptureResponse(ApiModel):
    capture: Capture


class ListCapturesResponse(ApiModel):
    captures: list[Capture]


# ── Chat ────────────────────────────────────

class ChatTurn(ApiModel):
    role: Literal["user", "assistant"]
    content: str

    @field_validator("content")
    @classmethod
    def _content(cls, value: str) -> str:
        return value.strip()[:TURN_MAX]


class ChatRequest(ApiModel):
    workspace_id: UUID
    question: str
    history: list[ChatTurn] = []

    @field_validator("question")
    @classmethod
    def _question(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("Ask a question.")
        if len(value) > QUESTION_MAX:
            raise ValueError(f"Keep questions under {QUESTION_MAX:,} characters.")
        return value

    @field_validator("history")
    @classmethod
    def _history(cls, value: list[ChatTurn]) -> list[ChatTurn]:
        # Only recent context matters; older turns are dropped, not rejected.
        return [turn for turn in value if turn.content][-HISTORY_MAX:]


class ChatSource(ApiModel):
    index: int
    capture_id: UUID
    title: str
    url: str
    site_name: Optional[str]
    snippet: str


class ChatResponse(ApiModel):
    answer: str
    sources: list[ChatSource]


# ── Misc ────────────────────────────────────

class HealthResponse(ApiModel):
    ok: bool
    service: Literal["synthesize-backend"] = "synthesize-backend"
    database: bool
