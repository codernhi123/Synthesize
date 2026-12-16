"""
Deterministic stand-in for the two OpenAI endpoints the backend uses, so the
whole stack runs without an API key or network.

  In tests:     httpx.MockTransport(FakeOpenAI().handle)
  As a server:  python -m apps.backend.tests.fake_openai --port 8787
                then start the backend with OPENAI_BASE_URL=http://127.0.0.1:8787/v1
                and any non-empty OPENAI_API_KEY.

Embeddings are hashed bags of words, so texts sharing words are close.
Chat answers quote the first sentence of up to two sources and cite them.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import math
import re
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any

import httpx

DIMENSIONS = 1536
WORD = re.compile(r"[a-z0-9]{3,}")
SOURCE_HEADER = re.compile(r"^\[(\d+)\] (.+) \((\S+)\)$")


def fake_embedding(text: str) -> list[float]:
    vector = [0.0] * DIMENSIONS
    for word in WORD.findall(text.lower()):
        vector[int(hashlib.sha256(word.encode()).hexdigest(), 16) % DIMENSIONS] += 1.0
    norm = math.sqrt(sum(value * value for value in vector))
    if norm == 0:
        vector[0], norm = 1.0, 1.0  # cosine distance is undefined for zero vectors
    return [value / norm for value in vector]


def _parse_sources(prompt: str) -> list[tuple[int, str, str]]:
    """[(index, title, first sentence)] from the backend's 'Sources:' block."""
    sources: list[tuple[int, str, str]] = []
    lines = prompt.split("\n")
    for i, line in enumerate(lines):
        match = SOURCE_HEADER.match(line)
        if not match:
            continue
        title = match.group(2)
        # Chunks start with the capture title; quote the first line of real text.
        body = next(
            (
                text.strip() for text in lines[i + 1:]
                if text.strip() and text.strip() != title
            ),
            title,
        )
        first_sentence = re.split(r"(?<=[.!?])\s", body, maxsplit=1)[0]
        sources.append((int(match.group(1)), title, first_sentence))
    return sources


def fake_answer(messages: list[dict[str, str]]) -> str:
    prompt = messages[-1]["content"]
    question = prompt.rsplit("Question:", 1)[-1].strip()
    sources = _parse_sources(prompt)[:2]
    if not sources:
        return "The sources do not cover this question."
    bullets = "\n".join(f"- {sentence} [{index}]" for index, _, sentence in sources)
    return f"Here is what your captures say about “{question}”:\n\n{bullets}"


def respond(path: str, payload: dict[str, Any]) -> tuple[int, dict[str, Any]]:
    if path.endswith("/embeddings"):
        inputs = payload["input"]
        inputs = [inputs] if isinstance(inputs, str) else inputs
        return 200, {
            "object": "list",
            "model": payload.get("model"),
            "data": [
                {"object": "embedding", "index": i, "embedding": fake_embedding(text)}
                for i, text in enumerate(inputs)
            ],
        }
    if path.endswith("/chat/completions"):
        return 200, {
            "object": "chat.completion",
            "model": payload.get("model"),
            "choices": [{
                "index": 0,
                "finish_reason": "stop",
                "message": {"role": "assistant", "content": fake_answer(payload["messages"])},
            }],
        }
    return 404, {"error": {"message": f"Unknown path {path}"}}


class FakeOpenAI:
    """httpx transport handler that records requests and can be told to fail."""

    def __init__(self) -> None:
        self.calls: list[tuple[str, dict[str, Any]]] = []
        self.fail_embeddings = False

    def handle(self, request: httpx.Request) -> httpx.Response:
        payload = json.loads(request.content or b"{}")
        self.calls.append((request.url.path, payload))
        if self.fail_embeddings and request.url.path.endswith("/embeddings"):
            return httpx.Response(500, json={"error": {"message": "boom"}})
        status, body = respond(request.url.path, payload)
        return httpx.Response(status, json=body)

    def transport(self) -> httpx.MockTransport:
        return httpx.MockTransport(self.handle)

    def chat_prompts(self) -> list[str]:
        return [
            payload["messages"][-1]["content"]
            for path, payload in self.calls
            if path.endswith("/chat/completions")
        ]


class _Handler(BaseHTTPRequestHandler):
    def do_POST(self) -> None:  # noqa: N802 (http.server API)
        length = int(self.headers.get("Content-Length", 0))
        status, body = respond(self.path, json.loads(self.rfile.read(length) or b"{}"))
        data = json.dumps(body).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def log_message(self, *_args) -> None:
        pass


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--port", type=int, default=8787)
    parser.add_argument("--host", default="127.0.0.1", help="0.0.0.0 to reach it from Docker")
    args = parser.parse_args()
    server = ThreadingHTTPServer((args.host, args.port), _Handler)
    print(f"Fake OpenAI listening on http://{args.host}:{args.port}/v1", flush=True)
    server.serve_forever()


if __name__ == "__main__":
    main()
