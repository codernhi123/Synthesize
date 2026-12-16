from __future__ import annotations

from apps.backend.api.rag import NO_SOURCES_ANSWER
from apps.backend.settings import DEFAULT_WORKSPACE_ID
from apps.backend.tests.conftest import wait_for


def capture_body(**overrides):
    body = {
        "workspaceId": DEFAULT_WORKSPACE_ID,
        "title": "Knowledge workers and AI search",
        "url": "https://example.com/ai-search",
        "excerpt": "Teams trust AI search answers when every claim links back to a visible source.",
        "note": "Provenance drives trust",
        "tags": ["AI", "Search"],
        "siteName": "Example",
        "captureType": "selection",
        "capturedAt": "2026-12-16T10:00:00Z",
    }
    body.update(overrides)
    return body


def capture_status(client, capture_id: str) -> str:
    return client.get(f"/captures/{capture_id}").json()["capture"]["status"]


def test_health_reports_database(client):
    response = client.get("/health")
    assert response.status_code == 200
    assert response.json() == {"ok": True, "service": "synthesize-backend", "database": True}


def test_create_capture_stores_and_indexes(client, db):
    response = client.post("/captures", json=capture_body())
    assert response.status_code == 201
    capture = response.json()["capture"]
    assert capture["title"] == "Knowledge workers and AI search"
    assert capture["tags"] == ["ai", "search"]
    assert capture["siteName"] == "Example"
    assert capture["status"] in ("pending", "indexed")

    wait_for(lambda: capture_status(client, capture["id"]) == "indexed")
    rows = db.execute(
        "SELECT count(*) FROM doc_embedding WHERE doc_id = %s", (capture["id"],)
    ).fetchone()
    assert rows[0] >= 1


def test_validation_errors_are_per_field(client):
    response = client.post(
        "/captures",
        json=capture_body(title=" ", url="ftp://nope", tags=["ai", "AI"]),
    )
    assert response.status_code == 422
    error = response.json()["error"]
    assert error["code"] == "validation_error"
    assert set(error["fields"]) == {"title", "url", "tags"}
    assert error["fields"]["tags"] == 'Duplicate tag: "ai".'

    empty = client.post("/captures", json=capture_body(excerpt="", note=" "))
    assert empty.status_code == 422
    assert empty.json()["error"]["fields"] == {"excerpt": "Add captured text or a note."}


def test_unknown_workspace_is_404(client):
    response = client.post(
        "/captures", json=capture_body(workspaceId="11111111-1111-1111-1111-111111111111")
    )
    assert response.status_code == 404
    assert response.json()["error"]["code"] == "workspace_not_found"


def test_list_and_delete(client, db):
    first = client.post("/captures", json=capture_body(title="First")).json()["capture"]
    second = client.post("/captures", json=capture_body(title="Second")).json()["capture"]
    wait_for(lambda: capture_status(client, first["id"]) == "indexed")

    titles = [c["title"] for c in client.get("/captures").json()["captures"]]
    assert titles == ["Second", "First"]

    assert client.delete(f"/captures/{first['id']}").status_code == 204
    assert client.delete(f"/captures/{first['id']}").status_code == 404
    assert [c["id"] for c in client.get("/captures").json()["captures"]] == [second["id"]]
    leftover = db.execute(
        "SELECT count(*) FROM doc_embedding WHERE doc_id = %s", (first["id"],)
    ).fetchone()
    assert leftover[0] == 0


def test_chat_without_captures_does_not_call_the_model(client, fake_openai):
    response = client.post(
        "/chat", json={"workspaceId": DEFAULT_WORKSPACE_ID, "question": "What do we know?"}
    )
    assert response.status_code == 200
    assert response.json() == {"answer": NO_SOURCES_ANSWER, "sources": []}
    assert fake_openai.chat_prompts() == []


def test_chat_answers_with_citations_from_relevant_captures(client, fake_openai):
    trust = client.post("/captures", json=capture_body()).json()["capture"]
    pricing = client.post(
        "/captures",
        json=capture_body(
            title="Pricing page teardown",
            url="https://example.com/pricing",
            excerpt="Seat based pricing dominates collaboration tools in this market.",
            note=None,
            tags=[],
        ),
    ).json()["capture"]
    for capture in (trust, pricing):
        wait_for(lambda c=capture: capture_status(client, c["id"]) == "indexed")

    response = client.post(
        "/chat",
        json={
            "workspaceId": DEFAULT_WORKSPACE_ID,
            "question": "Why do teams trust AI search answers?",
            "history": [{"role": "user", "content": "Hi"}, {"role": "assistant", "content": "Hello"}],
        },
    )
    assert response.status_code == 200
    body = response.json()
    assert "[1]" in body["answer"]
    assert body["sources"][0]["index"] == 1
    assert body["sources"][0]["captureId"] == trust["id"]
    assert body["sources"][0]["url"] == "https://example.com/ai-search"
    assert body["sources"][0]["snippet"].startswith("Teams trust AI search answers")

    [prompt] = fake_openai.chat_prompts()
    assert "[1] Knowledge workers and AI search (https://example.com/ai-search)" in prompt
    assert prompt.endswith("Question: Why do teams trust AI search answers?")
    chat_call = [p for path, p in fake_openai.calls if path.endswith("/chat/completions")][0]
    assert [m["role"] for m in chat_call["messages"]] == ["system", "user", "assistant", "user"]


def test_failed_embedding_marks_capture_failed(client, fake_openai):
    fake_openai.fail_embeddings = True
    capture = client.post("/captures", json=capture_body()).json()["capture"]
    wait_for(lambda: capture_status(client, capture["id"]) == "failed", timeout=20)


def test_chat_without_api_key_is_503(client_without_ai):
    created = client_without_ai.post("/captures", json=capture_body())
    assert created.status_code == 201
    assert created.json()["capture"]["status"] == "pending"

    response = client_without_ai.post(
        "/chat", json={"workspaceId": DEFAULT_WORKSPACE_ID, "question": "Anything?"}
    )
    assert response.status_code == 503
    assert response.json()["error"]["code"] == "ai_unavailable"


def test_follow_up_on_a_new_topic_ranks_the_new_topic_first(client):
    trust = client.post("/captures", json=capture_body()).json()["capture"]
    pricing = client.post(
        "/captures",
        json=capture_body(
            title="Pricing page teardown",
            url="https://example.com/pricing",
            excerpt="Seat based pricing dominates collaboration tools in this market.",
            note=None,
            tags=[],
        ),
    ).json()["capture"]
    for capture in (trust, pricing):
        wait_for(lambda c=capture: capture_status(client, c["id"]) == "indexed")

    response = client.post(
        "/chat",
        json={
            "workspaceId": DEFAULT_WORKSPACE_ID,
            "question": "What about pricing models?",
            "history": [
                {"role": "user", "content": "Why do teams trust AI search answers?"},
                {"role": "assistant", "content": "Visible sources [1]."},
            ],
        },
    )
    assert response.status_code == 200
    assert response.json()["sources"][0]["captureId"] == pricing["id"]


def test_site_name_from_page_metadata_is_trimmed_not_rejected(client):
    response = client.post("/captures", json=capture_body(siteName="x" * 400))
    assert response.status_code == 201
    assert len(response.json()["capture"]["siteName"]) == 300


def test_failed_captures_are_reindexed_on_restart(database, db, fake_openai):
    from fastapi.testclient import TestClient

    from apps.backend.api.main import create_app
    from apps.backend.tests.conftest import _settings

    fake_openai.fail_embeddings = True
    app = create_app(
        _settings(database, "test-key"),
        openai_transport=fake_openai.transport(),
        ingestion_retry_delay=0.1,
    )
    with TestClient(app) as first:
        capture = first.post("/captures", json=capture_body()).json()["capture"]
        wait_for(lambda: capture_status(first, capture["id"]) == "failed", timeout=20)

    fake_openai.fail_embeddings = False
    with TestClient(create_app(
        _settings(database, "test-key"),
        openai_transport=fake_openai.transport(),
    )) as second:
        wait_for(lambda: capture_status(second, capture["id"]) == "indexed")


def test_failed_captures_are_retried_while_running(database, db, fake_openai):
    from fastapi.testclient import TestClient

    from apps.backend.api.main import create_app
    from apps.backend.tests.conftest import _settings

    fake_openai.fail_embeddings = True
    app = create_app(
        _settings(database, "test-key"),
        openai_transport=fake_openai.transport(),
        ingestion_retry_delay=0.1,
        failed_sweep_interval=0.5,
    )
    with TestClient(app) as running:
        capture = running.post("/captures", json=capture_body()).json()["capture"]
        wait_for(lambda: capture_status(running, capture["id"]) == "failed", timeout=20)
        fake_openai.fail_embeddings = False  # the outage ends; no restart
        wait_for(lambda: capture_status(running, capture["id"]) == "indexed", timeout=20)
