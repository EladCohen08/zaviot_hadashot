"""Contract tests: summaries, pipeline_run rows and the advisory lock against the real schema v2."""

from __future__ import annotations

import datetime as dt

from tests.fakes import FakeEmbedder, FakeSummarizer
from tests.test_db_cluster import S, seed_sources, store
from zaviot_pipeline.db import PostgresRepository, connect
from zaviot_pipeline.stages.cluster import run_cluster
from zaviot_pipeline.stages.embed import run_embed
from zaviot_pipeline.stages.summarize import run_summarize

NOW = dt.datetime.now(dt.UTC)


def test_summaries_written_and_stale_cleared(repo: PostgresRepository) -> None:
    seed_sources(repo)
    store(repo, ("iran: missiles", "ynet", 0), ("iran: sirens", "walla", 1), ("iran: more", "maariv", 2))
    run_embed(repo, FakeEmbedder(dim=1024), S)
    run_cluster(repo, S, now=NOW)
    [story] = repo.stories_to_summarize(NOW - dt.timedelta(hours=72), 10)
    assert [a.source_id for a in story.articles] == ["ynet", "walla", "maariv"]
    assert [a.lean for a in story.articles] == [None, None, "RIGHT"]

    assert run_summarize(repo, FakeSummarizer(), S, now=NOW) == {
        "summaries": 1,
        "summaries_failed": 0,
        "summaries_pending": 0,
    }
    row = repo.conn.execute(
        "SELECT title, summary, summary_stale, summary_article_count, summary_updated_at IS NOT NULL, "
        "topic::text FROM story"
    ).fetchone()
    assert row is not None
    title, summary, stale, n, stamped, topic = row
    assert title == "neutral: iran: missiles"
    assert isinstance(summary, dict)
    assert summary["version"] == 1
    assert "_topic" not in summary  # the web's summary shape has no topic: it lands on story.topic
    assert topic == "SECURITY"
    assert (stale, n, stamped) == (False, 3, True)
    assert repo.stories_to_summarize(NOW - dt.timedelta(hours=72), 10) == []


def test_old_or_single_outlet_stories_are_not_summarised(repo: PostgresRepository) -> None:
    seed_sources(repo)
    store(repo, ("a: x", "ynet", 0), ("a: y", "walla", 1), ("b: z", "ynet", 2))
    run_embed(repo, FakeEmbedder(dim=1024), S)
    run_cluster(repo, S, now=NOW)
    repo.conn.execute("UPDATE story SET last_activity_at = now() - interval '5 days'")
    assert repo.stories_to_summarize(NOW - dt.timedelta(hours=72), 10) == []


def test_lock_and_run_rows(repo: PostgresRepository, pg_url: str) -> None:
    assert repo.try_lock()
    with connect(pg_url) as other:
        assert PostgresRepository(other).try_lock() is False
    dead = repo.start_run("cron", "abc")
    live = repo.start_run("cron", "abc")  # a run that died never finished: marked FAILED
    repo.finish_run(live, "OK", {"inserted": 2}, None)
    rows = dict(
        (str(r[0]), r[1:])
        for r in repo.conn.execute("SELECT id, status::text, counts, error, git_sha FROM pipeline_run")
    )
    assert rows[dead][0] == "FAILED"
    assert rows[dead][2] == "interrupted: no finish recorded"
    assert rows[live] == ("OK", {"inserted": 2}, None, "abc")
    repo.unlock()
    with connect(pg_url) as other:
        r2 = PostgresRepository(other)
        assert r2.try_lock()
        r2.unlock()
