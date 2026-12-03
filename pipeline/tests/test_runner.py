from __future__ import annotations

import datetime as dt
import json
import time
from collections.abc import Sequence

import httpx
import pytest
import respx
from pydantic import SecretStr

from tests.fakes import FakeEmbedder, FakeRepository, FakeSummarizer
from tests.test_ingest import MAPPING, NOW, fixture_fetcher, make_repo
from zaviot_pipeline.config import Settings
from zaviot_pipeline.ingest.pages import PageInfo, PageTarget
from zaviot_pipeline.runner import SIGNATURE_HEADER, RunOutcome, notify, run_once, sign
from zaviot_pipeline.summarizer import QuotaError


async def no_pages(targets: Sequence[PageTarget]) -> dict[str, PageInfo]:
    return {}


def go(repo: FakeRepository, **kw: object) -> RunOutcome:
    params: dict[str, object] = {
        "embedder": FakeEmbedder(),
        "summarizer": FakeSummarizer(),
        "trigger": "test",
        "now": lambda: NOW,
        "fetcher": fixture_fetcher(MAPPING),
        "page_fetcher": no_pages,
    } | kw
    return run_once(repo, Settings(join_threshold=0.95), **params)  # type: ignore[arg-type]


def test_full_run_records_counts_and_releases_lock() -> None:
    repo = make_repo()
    repo.now = NOW
    out = go(repo)
    assert out.status == "OK"
    assert out.exit_code == 0
    assert out.run_id is not None
    run = repo.runs[out.run_id]
    assert run["status"] == "OK"
    assert run["trigger"] == "test"
    c = out.counts
    assert c["inserted"] == c["embedded"] == c["clustered"] > 0
    assert c["stories_new"] > 0
    assert "duration_ms" in c
    assert repo.locked is False
    assert all(a["story_id"] for a in repo.articles.values())

    again = go(repo)
    assert again.status == "OK"
    assert again.counts["inserted"] == again.counts["embedded"] == again.counts["clustered"] == 0


def test_second_run_while_locked_does_nothing() -> None:
    repo = make_repo()
    repo.locked = True
    assert go(repo).status == "LOCKED"
    assert repo.runs == {}
    assert repo.articles == {}


def test_model_failure_fails_the_run_and_the_next_run_resumes() -> None:
    repo = make_repo()
    repo.now = NOW
    out = go(repo, embedder=FakeEmbedder(fail=True))
    assert out.status == "FAILED"
    assert out.exit_code == 1
    assert out.error is not None
    assert out.error.startswith("embed: EmbeddingError")
    assert repo.runs[str(out.run_id)]["status"] == "FAILED"
    assert repo.locked is False
    assert all(a["embedding"] is None for a in repo.articles.values())  # ingest committed, embed did not

    ok = go(repo)
    assert ok.status == "OK"
    assert ok.counts["inserted"] == 0
    assert ok.counts["embedded"] == ok.counts["clustered"] == len(repo.articles)


def test_no_key_and_quota_do_not_fail_the_run() -> None:
    repo = make_repo()
    repo.now = NOW
    repo.leans = {"s-ynet": "CENTER", "s-maariv": "RIGHT"}
    # stories with >= 2 outlets exist only if something joins; a low threshold makes that happen
    out = run_once(
        repo,
        Settings(join_threshold=-1.0),
        embedder=FakeEmbedder(),
        summarizer=None,
        now=lambda: NOW,
        fetcher=fixture_fetcher(MAPPING),
        page_fetcher=no_pages,
    )
    assert out.status == "OK"
    assert out.counts["summaries_skipped_no_key"] >= 1
    stale = [s for s in repo.stories.values() if s["summary_stale"]]
    assert stale

    out = go(repo, summarizer=FakeSummarizer(fail_with=QuotaError("429")))
    assert out.status == "PARTIAL"
    assert out.exit_code == 0
    assert all(s["summary_stale"] for s in stale)

    out = go(repo)
    assert out.counts["summaries"] == len(stale)
    assert not any(s["summary_stale"] for s in repo.stories.values())
    assert all(s["title"].startswith("neutral: ") for s in stale)


@respx.mock
def test_notify_signs_revalidate_and_pings_healthcheck() -> None:
    s = Settings(
        revalidate_url="https://site.example/api/revalidate",
        revalidate_secret=SecretStr("shh"),
        healthcheck_url="https://hc.example/ping/abc",
    )
    rv = respx.post("https://site.example/api/revalidate").mock(return_value=httpx.Response(200))
    ok = respx.post("https://hc.example/ping/abc").mock(return_value=httpx.Response(200))
    fail = respx.post("https://hc.example/ping/abc/fail").mock(return_value=httpx.Response(200))

    notify(s, RunOutcome("OK", "r1", {"inserted": 3}))
    req = rv.calls.last.request
    sent = json.loads(req.content)
    assert sent["run_id"] == "r1"
    assert abs(sent["ts"] - time.time()) < 5
    assert req.headers[SIGNATURE_HEADER] == sign(req.content, "shh")
    assert ok.called

    notify(s, RunOutcome("FAILED", "r2", {}, "embed: boom"))
    assert rv.call_count == 1  # nothing to refresh after a failed run
    assert fail.calls.last.request.content == b"embed: boom"


@respx.mock
def test_notify_never_raises() -> None:
    respx.post("https://hc.example/x").mock(side_effect=httpx.ConnectError("down"))
    notify(Settings(healthcheck_url="https://hc.example/x"), RunOutcome("OK", "r", {}))


def test_now_is_timezone_aware() -> None:
    assert NOW.tzinfo is dt.UTC


def test_empty_env_values_mean_unset(monkeypatch: pytest.MonkeyPatch) -> None:
    for k in ("DATABASE_URL", "GEMINI_API_KEY", "REVALIDATE_URL"):
        monkeypatch.setenv(k, "")
    s = Settings()
    assert not s.gemini_api_key
    assert not s.revalidate_url
    with pytest.raises(RuntimeError, match="DATABASE_URL"):
        s.require_database_url()


@respx.mock
def test_cli_pings_fail_when_the_database_is_down(monkeypatch: pytest.MonkeyPatch) -> None:
    from zaviot_pipeline import cli

    monkeypatch.setenv("DATABASE_URL", "postgresql://u:p@127.0.0.1:1/none?connect_timeout=2")
    monkeypatch.setenv("HEALTHCHECK_URL", "https://hc.example/ping/abc")
    fail = respx.post("https://hc.example/ping/abc/fail").mock(return_value=httpx.Response(200))
    assert cli.main(["run", "--no-summaries"]) == 1
    assert fail.called
    assert b"OperationalError" in fail.calls.last.request.content
