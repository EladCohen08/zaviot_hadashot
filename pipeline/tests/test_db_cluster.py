"""Contract tests: embed + cluster stages against the real schema v2 (halfvec, refresh_story_stats)."""

from __future__ import annotations

import datetime as dt

import numpy as np

from tests.fakes import FakeEmbedder
from zaviot_pipeline.config import Settings
from zaviot_pipeline.db import PostgresRepository
from zaviot_pipeline.ingest.models import ArticleKind, Item, Topic
from zaviot_pipeline.ingest.prepare import SourceRow
from zaviot_pipeline.stages.cluster import run_cluster
from zaviot_pipeline.stages.embed import run_embed

NOW = dt.datetime.now(dt.UTC)
S = Settings(join_threshold=0.8)


def store(repo: PostgresRepository, *rows: tuple[str, str, int]) -> list[str]:
    items = [
        Item(
            url=f"https://{src}.example/{n}",
            title=title,
            description=None,
            image_url=None,
            published_at=NOW - dt.timedelta(minutes=60 - n),
            kind=ArticleKind.ARTICLE,
            topic=Topic.SECURITY if n == 0 else None,
            source_id=src,
        )
        for title, src, n in rows
    ]
    with repo.transaction():
        return [aid for aid, _ in repo.store_articles(items).inserted]


def seed_sources(repo: PostgresRepository) -> None:
    with repo.transaction():
        repo.create_sources([SourceRow(s, s, s, f"{s}.example") for s in ("ynet", "walla", "maariv")])
    repo.conn.execute("UPDATE source SET lean = 'RIGHT' WHERE id = 'maariv'")


def test_embed_cluster_round_trip(repo: PostgresRepository) -> None:
    seed_sources(repo)
    a1, a2, a3 = store(
        repo, ("iran: missiles", "ynet", 0), ("iran: sirens", "walla", 1), ("budget: vote", "ynet", 2)
    )
    emb = FakeEmbedder(dim=1024)
    assert run_embed(repo, emb, S)["embedded"] == 3
    (model,) = repo.conn.execute("SELECT DISTINCT embedding_model FROM article").fetchone() or ("",)
    assert model == "BAAI/bge-m3"

    c = run_cluster(repo, S, now=NOW)
    assert (c["clustered"], c["stories_new"]) == (3, 2)
    rows: dict[str, str] = {
        str(a): str(s)
        for a, s in repo.conn.execute("SELECT a.id, s.id FROM article a JOIN story s ON s.id = a.story_id")
    }
    assert rows[a1] == rows[a2] != rows[a3]
    story = repo.conn.execute(
        """SELECT title, topic::text, article_count, source_count, count_unrated, summary_stale,
                  first_source_id, last_activity_at, centroid IS NOT NULL
           FROM story WHERE id = %s""",
        [rows[a1]],
    ).fetchone()
    assert story is not None
    assert story[:7] == ("iran: missiles", "SECURITY", 2, 2, 2, True, "ynet")
    last = story[7]
    assert isinstance(last, dt.datetime)
    assert abs((last - (NOW - dt.timedelta(minutes=59))).total_seconds()) < 1
    assert story[8] is True
    single = repo.conn.execute("SELECT summary_stale FROM story WHERE id = %s", [rows[a3]]).fetchone()
    assert single == (False,)

    # the stored centroid seeds the next run: a third outlet joins the same story
    seeds = {s.story_id: s for s in repo.active_stories(NOW - dt.timedelta(days=3))}
    assert seeds[rows[a1]].size == 2
    expected = emb.embed(["iran: missiles", "iran: sirens"]).astype(np.float64).sum(0)
    np.testing.assert_allclose(seeds[rows[a1]].centroid_sum, expected, atol=2e-3)

    [a4] = store(repo, ("iran: interceptions", "maariv", 3))
    run_embed(repo, emb, S)
    c2 = run_cluster(repo, S, now=NOW)
    assert c2["joined_existing"] == 1
    got = repo.conn.execute(
        "SELECT a.story_id, s.article_count, s.count_right FROM article a JOIN story s ON s.id = a.story_id "
        "WHERE a.id = %s",
        [a4],
    ).fetchone()
    assert got == (rows[a1], 3, 1)
    assert run_cluster(repo, S, now=NOW)["clustered"] == 0


def test_backlog_older_than_lookback_is_not_clustered(repo: PostgresRepository) -> None:
    seed_sources(repo)
    [aid] = store(repo, ("old: news", "ynet", 0))
    repo.conn.execute("UPDATE article SET ingested_at = now() - interval '30 days' WHERE id = %s", [aid])
    run_embed(repo, FakeEmbedder(dim=1024), S)
    assert run_cluster(repo, S, now=NOW)["clustered"] == 0


def test_embed_order_recent_oldest_first_then_backlog(repo: PostgresRepository) -> None:
    seed_sources(repo)
    ids = store(repo, ("a: 1", "ynet", 0), ("a: 2", "ynet", 1), ("a: 3", "ynet", 2))
    repo.conn.execute("UPDATE article SET ingested_at = now() - interval '30 days' WHERE id = %s", [ids[0]])
    assert [aid for aid, _ in repo.articles_to_embed(10)] == [ids[1], ids[2], ids[0]]
