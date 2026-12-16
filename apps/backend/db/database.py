import psycopg
from pgvector.psycopg import register_vector

from ..settings import Settings

DB_PARAMS = Settings.from_env().db_params


def get_connection():
    """Establishes and returns a connection to the PostgreSQL database."""
    # Connect to the database
    conn = psycopg.connect(**DB_PARAMS)

    # CRITICAL FOR RAG: This tells the connection how to read/write pgvector data
    register_vector(conn)

    return conn
