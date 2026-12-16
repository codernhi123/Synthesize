"""
Integration tests need PostgreSQL with pgvector. They create (and drop) a
`synthesize_test` database on the server named by TEST_DB_HOST/PORT/USER/PASSWORD,
falling back to DB_HOST/DB_PORT/DB_USER/DB_PASSWORD. Without a reachable server
they are skipped.
"""

from __future__ import annotations

import os
import time
from pathlib import Path
from typing import Callable

import psycopg
import pytest
from fastapi.testclient import TestClient

from apps.backend.api.main import create_app
from apps.backend.settings import Settings
from apps.backend.tests.fake_openai import FakeOpenAI

MIGRATIONS = sorted((Path(__file__).parents[1] / "db" / "migrations").glob("*.sql"))
TEST_DB = "synthesize_test"


def _server_params() -> dict:
    env = os.environ.get
    return {
        "host": env("TEST_DB_HOST") or env("DB_HOST") or "localhost",
        "port": int(env("TEST_DB_PORT") or env("DB_PORT") or 5432),
        "user": env("TEST_DB_USER") or env("DB_USER") or "postgres",
        "password": env("TEST_DB_PASSWORD") or env("DB_PASSWORD") or "",
    }


@pytest.fixture(scope="session")
def database() -> dict:
    params = _server_params()
    try:
        admin = psycopg.connect(dbname="postgres", autocommit=True, connect_timeout=3, **params)
    except psycopg.OperationalError as error:
        pytest.skip(f"PostgreSQL is not reachable for integration tests: {error}")

    with admin:
        admin.execute(f"DROP DATABASE IF EXISTS {TEST_DB} WITH (FORCE)")
        admin.execute(f"CREATE DATABASE {TEST_DB}")

    with psycopg.connect(dbname=TEST_DB, autocommit=True, **params) as conn:
        for migration in MIGRATIONS:
            conn.execute(migration.read_text())

    yield {**params, "dbname": TEST_DB}

    with psycopg.connect(dbname="postgres", autocommit=True, **params) as admin:
        admin.execute(f"DROP DATABASE IF EXISTS {TEST_DB} WITH (FORCE)")


@pytest.fixture
def db(database: dict):
    with psycopg.connect(autocommit=True, **database) as conn:
        conn.execute("TRUNCATE captures, doc_embedding")
        yield conn


def _settings(database: dict, api_key: str | None) -> Settings:
    return Settings(
        db_host=database["host"],
        db_port=database["port"],
        db_name=database["dbname"],
        db_user=database["user"],
        db_password=database["password"],
        openai_api_key=api_key,
        openai_base_url="https://fake-openai.test/v1",
    )


@pytest.fixture
def fake_openai() -> FakeOpenAI:
    return FakeOpenAI()


@pytest.fixture
def client(database: dict, db, fake_openai: FakeOpenAI):
    app = create_app(
        _settings(database, "test-key"),
        openai_transport=fake_openai.transport(),
        ingestion_retry_delay=0.1,
    )
    with TestClient(app) as test_client:
        yield test_client


@pytest.fixture
def client_without_ai(database: dict, db):
    with TestClient(create_app(_settings(database, None))) as test_client:
        yield test_client


def wait_for(predicate: Callable[[], bool], timeout: float = 10.0) -> None:
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        if predicate():
            return
        time.sleep(0.05)
    raise AssertionError("Timed out waiting for condition")
