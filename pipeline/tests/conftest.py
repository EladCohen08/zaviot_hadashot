"""Postgres fixtures. Integration tests run only when TEST_DATABASE_URL points at a server with pgvector
(CI starts one; locally e.g. `docker run -p 54340:5432 -e POSTGRES_PASSWORD=test pgvector/pgvector:pg17`).
Each session creates a throwaway database, applies the Prisma migrations from packages/db, drops it."""

from __future__ import annotations

import os
import secrets
from collections.abc import Generator
from pathlib import Path
from typing import LiteralString, cast

import psycopg
import pytest
from psycopg import sql
from psycopg.conninfo import make_conninfo

from zaviot_pipeline.db import PostgresRepository, connect

MIGRATIONS = Path(__file__).resolve().parents[2] / "packages" / "db" / "prisma" / "migrations"


@pytest.fixture(scope="session")
def pg_url() -> Generator[str]:
    base = os.environ.get("TEST_DATABASE_URL")
    if not base:
        pytest.skip("TEST_DATABASE_URL not set")
    name = f"zaviot_test_{secrets.token_hex(4)}"
    with psycopg.connect(base, autocommit=True) as admin:
        admin.execute(sql.SQL("CREATE DATABASE {}").format(sql.Identifier(name)))
    url = make_conninfo(base, dbname=name)
    try:
        with psycopg.connect(url, autocommit=True) as conn:
            for sql_file in sorted(MIGRATIONS.glob("*/migration.sql")):
                conn.execute(cast(LiteralString, sql_file.read_text()))
        yield url
    finally:
        with psycopg.connect(base, autocommit=True) as admin:
            admin.execute(sql.SQL("DROP DATABASE IF EXISTS {} WITH (FORCE)").format(sql.Identifier(name)))


@pytest.fixture
def repo(pg_url: str) -> Generator[PostgresRepository]:
    conn = connect(pg_url)
    for table in ("article", "story", "source_feed", "source", "pipeline_run"):
        conn.execute(sql.SQL("TRUNCATE {} CASCADE").format(sql.Identifier(table)))
    try:
        yield PostgresRepository(conn)
    finally:
        conn.close()
