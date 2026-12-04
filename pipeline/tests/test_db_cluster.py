"""Contract tests: embed + cluster stages against the real schema v2 (halfvec, refresh_story_stats)."""

from __future__ import annotations

import datetime as dt

import numpy as np

from tests.fakes import FakeEmbedder
from tests.test_stages import cos_model
from zaviot_pipeline.config import Settings
from zaviot_pipeline.db import PostgresRepository
from zaviot_pipeline.ingest.models import ArticleKind, Item, Topic
from zaviot_pipeline.ingest.prepare import SourceRow
from zaviot_pipeline.repository import Membership
from zaviot_pipeline.stages.cluster import run_cluster
from zaviot_pipeline.stages.embed import run_embed
from zaviot_pipeline.stages.prune import run_prune

NOW = dt.datetime.now(dt.UTC)
S = Settings(window_hours=72)
M = cos_model()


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

    c = run_cluster(repo, S, now=NOW, model=M)
    assert (c["clustered"], c["stories_new"]) == (3, 2)
    rows: dict[str, str] = {
        str(a): str(s)
        for a, s in repo.conn.execute("SELECT a.id, s.id FROM article a JOIN story s ON s.id = a.story_id")
    }
    assert rows[a1] == rows[a2] != rows[a3]
    story = repo.conn.execute(
        """SELECT title, topic::text, article_count, source_count, count_unrated, summary_stale,
                  first_source_id, last_activity_at
           FROM story WHERE id = %s""",
        [rows[a1]],
    ).fetchone()
    assert story is not None
    assert story[:7] == ("iran: missiles", "SECURITY", 2, 2, 2, True, "ynet")
    last = story[7]
    assert isinstance(last, dt.datetime)
    assert abs((last - (NOW - dt.timedelta(minutes=59))).total_seconds()) < 1
    single = repo.conn.execute("SELECT summary_stale FROM story WHERE id = %s", [rows[a3]]).fetchone()
    assert single == (False,)

    # the window read returns each article with its lead, outlet and current story
    win = {a.id: a for a in repo.articles_to_group(NOW - dt.timedelta(hours=72), NOW, 100)}
    assert (win[a1].story_id, win[a1].source_id, win[a1].lead) == (rows[a1], "ynet", None)
    assert [a.id for a in win.values()] == [a1, a2, a3]  # oldest first
    np.testing.assert_allclose(win[a1].vector, emb.embed(["iran: missiles"])[0], atol=2e-3)

    # a later run: a third outlet joins the same story
    [a4] = store(repo, ("iran: interceptions", "maariv", 3))
    run_embed(repo, emb, S)
    c2 = run_cluster(repo, S, now=NOW, model=M)
    assert c2["joined_existing"] == 1
    got = repo.conn.execute(
        "SELECT a.story_id, s.article_count, s.count_right FROM article a JOIN story s ON s.id = a.story_id "
        "WHERE a.id = %s",
        [a4],
    ).fetchone()
    assert got == (rows[a1], 3, 1)
    assert run_cluster(repo, S, now=NOW, model=M)["clustered"] == 0


def test_moving_an_article_refreshes_both_stories(repo: PostgresRepository) -> None:
    seed_sources(repo)
    a1, a2, a3 = store(
        repo, ("iran: missiles", "ynet", 0), ("iran: sirens", "walla", 1), ("budget: vote", "maariv", 2)
    )
    run_embed(repo, FakeEmbedder(dim=1024), S)
    run_cluster(repo, S, now=NOW, model=M)
    s_iran, s_budget = (
        str((repo.conn.execute("SELECT story_id FROM article WHERE id = %s", [a]).fetchone() or [""])[0])
        for a in (a1, a3)
    )
    # regrouping decided the newest Iran article belongs with the budget story: move it
    with repo.transaction():
        repo.save_clusters([], [Membership(a2, s_budget, 0.5)])
    rows = repo.conn.execute("SELECT id, article_count, last_activity_at FROM story").fetchall()
    got = {str(r[0]): (r[1], r[2]) for r in rows}
    published = {str(r[0]): r[1] for r in repo.conn.execute("SELECT id, published_at FROM article")}
    assert got[s_iran] == (1, published[a1])  # lost its newest article: no longer sorts as fresh
    assert got[s_budget] == (2, published[a3])
    # and back, plus the budget article: the emptied story keeps its row at 0 articles
    with repo.transaction():
        repo.save_clusters([], [Membership(a2, s_iran, 0.5), Membership(a3, s_iran, 0.5)])
    counts = {str(r[0]): r[1] for r in repo.conn.execute("SELECT id, article_count FROM story")}
    assert counts == {s_iran: 3, s_budget: 0}
    stale = repo.conn.execute("SELECT summary_stale FROM story WHERE id = %s", [s_iran]).fetchone()
    assert stale == (True,)


def test_backlog_older_than_lookback_is_not_clustered(repo: PostgresRepository) -> None:
    seed_sources(repo)
    [aid] = store(repo, ("old: news", "ynet", 0))
    repo.conn.execute(
        "UPDATE article SET ingested_at = now() - interval '30 days', published_at = ingested_at - interval "
        "'30 days' WHERE id = %s",
        [aid],
    )
    run_embed(repo, FakeEmbedder(dim=1024), S)
    assert run_cluster(repo, S, now=NOW, model=M)["clustered"] == 0


def test_late_article_outside_the_window_is_still_grouped(repo: PostgresRepository) -> None:
    seed_sources(repo)
    [aid] = store(repo, ("late: news", "ynet", 0))
    repo.conn.execute("UPDATE article SET published_at = now() - interval '5 days' WHERE id = %s", [aid])
    run_embed(repo, FakeEmbedder(dim=1024), S)
    assert run_cluster(repo, S, now=NOW, model=M)["clustered"] == 1


def test_embed_newest_first_and_never_a_settled_row(repo: PostgresRepository) -> None:
    seed_sources(repo)
    ids = store(repo, ("a: 1", "ynet", 0), ("a: 2", "ynet", 1), ("a: 3", "ynet", 2))
    repo.conn.execute(
        "UPDATE article SET ingested_at = now() - interval '30 days',"
        " published_at = now() - interval '30 days' WHERE id = %s",
        [ids[0]],
    )
    since, ingested = NOW - dt.timedelta(hours=72), NOW - dt.timedelta(hours=48)
    assert [aid for aid, _ in repo.articles_to_embed(since, ingested, 10)] == [ids[2], ids[1]]
    assert [aid for aid, _ in repo.articles_to_embed(since, ingested, 1)] == [
        ids[2]
    ]  # a backlog: today first


def test_prune_slims_settled_rows_and_drops_unshown_ones(repo: PostgresRepository) -> None:
    seed_sources(repo)
    a1, a2, a3, a4 = store(
        repo,
        ("iran: missiles", "ynet", 0),
        ("iran: sirens", "walla", 1),
        ("budget: vote", "ynet", 2),
        ("fresh: news", "maariv", 3),
    )
    run_embed(repo, FakeEmbedder(dim=1024), S)
    run_cluster(repo, S, now=NOW, model=M)
    repo.conn.execute("UPDATE article SET lead = 'x', description = 'y'")
    old = "now() - interval '6 days'"
    repo.conn.execute(
        f"UPDATE article SET published_at = {old}, ingested_at = {old} WHERE id = ANY(%s)", [[a1, a2, a3]]
    )
    repo.conn.execute(f"UPDATE story SET last_activity_at = {old} WHERE id IN (SELECT story_id FROM article)")
    repo.conn.execute(
        "UPDATE story SET last_activity_at = now() WHERE id = (SELECT story_id FROM article WHERE id = %s)",
        [a4],
    )

    c = run_prune(repo, S, now=NOW)

    assert (c["pruned_unshown"], c["pruned_stories"], c["pruned_slimmed"]) == (1, 1, 2)
    rows = {
        str(r[0]): r[1:]
        for r in repo.conn.execute("SELECT id, embedding IS NULL, lead, description, story_id FROM article")
    }
    assert set(rows) == {a1, a2, a4}  # the one-outlet budget story is gone
    assert rows[a1][:3] == (True, None, None)
    assert rows[a1][3] is not None
    assert rows[a4][:3] == (False, "x", "y")  # not settled: untouched
    n_stories = repo.conn.execute("SELECT count(*) FROM story").fetchone()
    assert n_stories == (2,)

    # a settled member of a story that is still active keeps its text
    a5 = store(repo, ("iran: talks", "maariv", 4))[0]
    run_embed(repo, FakeEmbedder(dim=1024), S)
    repo.conn.execute(
        f"UPDATE article SET published_at = {old}, ingested_at = {old}, lead = 'z',"
        " story_id = (SELECT story_id FROM article WHERE id = %s) WHERE id = %s",
        [a4, a5],
    )
    run_prune(repo, S, now=NOW)
    assert repo.conn.execute("SELECT lead FROM article WHERE id = %s", [a5]).fetchone() == ("z",)
    repo.conn.execute("DELETE FROM article WHERE id = %s", [a5])

    # archive: everything older than archive_days goes, stories included
    c = run_prune(repo, Settings(window_hours=72, archive_days=5), now=NOW)
    assert c["pruned_archive"] == 2
    assert repo.conn.execute("SELECT count(*) FROM story").fetchone() == (1,)
