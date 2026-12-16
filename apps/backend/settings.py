"""Backend configuration, read once from environment variables."""

from __future__ import annotations

import os
from dataclasses import dataclass
from typing import Any, Optional

DEFAULT_WORKSPACE_ID = "00000000-0000-0000-0000-000000000001"


def _env(*names: str, default: Optional[str] = None) -> Optional[str]:
    """First non-empty value among `names`."""
    for name in names:
        value = os.environ.get(name)
        if value:
            return value
    return default


@dataclass(frozen=True)
class Settings:
    db_host: str = "localhost"
    db_port: int = 5432
    db_name: str = "synthesize_db"
    db_user: str = "synthesize_admin"
    db_password: str = ""
    openai_api_key: Optional[str] = None
    openai_base_url: str = "https://api.openai.com/v1"
    embedding_model: str = "text-embedding-3-small"
    chat_model: str = "gpt-5-mini"
    cors_origin_regex: str = (
        r"^(chrome-extension://[a-p]{32}|https?://(localhost|127\.0\.0\.1)(:\d+)?)$"
    )

    @classmethod
    def from_env(cls) -> "Settings":
        # docker-compose passes DB_*; POSTGRES_* is what the db container uses.
        return cls(
            db_host=_env("DB_HOST", default="localhost"),
            db_port=int(_env("DB_PORT", default="5432")),
            db_name=_env("DB_NAME", "POSTGRES_DB", default="synthesize_db"),
            db_user=_env("DB_USER", "POSTGRES_USER", default="synthesize_admin"),
            db_password=_env("DB_PASSWORD", "POSTGRES_PASSWORD", default=""),
            openai_api_key=_env("OPENAI_API_KEY"),
            openai_base_url=_env("OPENAI_BASE_URL", default="https://api.openai.com/v1"),
            embedding_model=_env("OPENAI_EMBEDDING_MODEL", default="text-embedding-3-small"),
            chat_model=_env("OPENAI_CHAT_MODEL", default="gpt-5-mini"),
        )

    @property
    def db_params(self) -> dict[str, Any]:
        return {
            "dbname": self.db_name,
            "user": self.db_user,
            "password": self.db_password,
            "host": self.db_host,
            "port": self.db_port,
        }
