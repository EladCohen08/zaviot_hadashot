from __future__ import annotations

import datetime as dt
import json

import numpy as np
import pytest

from tests.fakes import FakeEmbedder, FakeRepository
from zaviot_pipeline.config import Settings
from zaviot_pipeline.embedder import EmbeddingError
from zaviot_pipeline.evaluation.fixture import BASELINE_PATH, VectorStore, load_fixture
from zaviot_pipeline.evaluation.metrics import cluster_scores, gold_labels
from zaviot_pipeline.ingest.models import ArticleKind, Item
from zaviot_pipeline.stages.cluster import run_cluster
from zaviot_pipeline.stages.embed import run_embed

NOW = dt.datetime(2026, 12, 3, 12, tzinfo=dt.UTC)


def add(repo: FakeRepository, title: str, source: str, minutes_ago: float) -> str:
    it = Item(
        url=f"https://{source}.co.il/{abs(hash((title, source)))}",
        title=title,
        description=None,
        image_url=None,
        published_at=NOW - dt.timedelta(minutes=minutes_ago),
        kind=ArticleKind.ARTICLE,
        topic=None,
        source_id=source,
    )
    [(aid, _)] = repo.store_articles([it]).inserted
    return aid


def settings(**kw: float) -> Settings:
    return Settings(join_threshold=kw.get("t", 0.8), window_hours=72)


def test_embed_then_cluster_groups_by_story() -> None:
    repo = FakeRepository()
    repo.now = NOW
    a1 = add(repo, "iran: missiles at the north", "ynet", 50)
    a2 = add(repo, "iran: sirens in Haifa", "walla", 40)
    a3 = add(repo, "budget: vote tonight", "ynet", 30)
    assert run_embed(repo, FakeEmbedder(), settings())["embedded"] == 3
    counts = run_cluster(repo, settings(), now=NOW)
    assert counts == {
        "clustered": 3,
        "stories_new": 2,
        "stories_grown": 0,
        "stories_active": 0,
        "joined_existing": 0,
    }
    s_iran = repo.articles[a1]["story_id"]
    assert repo.articles[a2]["story_id"] == s_iran != repo.articles[a3]["story_id"]
    story = repo.stories[s_iran]
    assert story["title"] == "iran: missiles at the north"  # first article's headline until summarised
    assert story["summary_stale"] is True  # 2 outlets -> needs a summary
    assert repo.stories[repo.articles[a3]["story_id"]]["summary_stale"] is False  # one outlet: not shown

    # idempotent: nothing left to do
    assert run_embed(repo, FakeEmbedder(), settings())["embedded"] == 0
    assert run_cluster(repo, settings(), now=NOW)["clustered"] == 0

    # a later run: the new article joins the story stored in the "DB"
    a4 = add(repo, "iran: interceptions over Galilee", "maariv", 5)
    run_embed(repo, FakeEmbedder(), settings())
    counts = run_cluster(repo, settings(), now=NOW)
    assert counts["joined_existing"] == 1
    assert repo.articles[a4]["story_id"] == s_iran
    assert repo.articles[a4]["story_similarity"] > 0.8
    assert len(repo.stories) == 2


def test_model_error_raises_and_writes_nothing() -> None:
    repo = FakeRepository()
    aid = add(repo, "x: y", "ynet", 1)
    with pytest.raises(EmbeddingError):
        run_embed(repo, FakeEmbedder(fail=True), settings())
    assert repo.articles[aid]["embedding"] is None
    assert repo.transactions == 0  # the stage never opened its write transaction


def test_cluster_failure_rolls_back() -> None:
    repo = FakeRepository()
    repo.now = NOW
    aid = add(repo, "x: y", "ynet", 1)
    run_embed(repo, FakeEmbedder(), settings())
    repo.fail_on = "save_clusters"
    with pytest.raises(RuntimeError):
        run_cluster(repo, settings(), now=NOW)
    assert repo.articles[aid]["story_id"] is None
    assert repo.stories == {}
    repo.fail_on = None
    assert run_cluster(repo, settings(), now=NOW)["clustered"] == 1  # the next run resumes


def test_incremental_runs_match_the_batch_eval() -> None:
    """G2's 443 real articles through the cluster stage in 6 runs (stories round-trip through the fake DB at
    float16, like halfvec) must score like the one-shot eval."""
    fx = load_fixture()
    w = next(x for x in fx.windows if x.name == "G2")
    vecs = VectorStore.from_npz().get(w.titles)
    hours = w.hours
    order = np.argsort(hours, kind="stable")
    repo = FakeRepository()
    t0 = dt.datetime.fromtimestamp(float(hours.max()) * 3600, tz=dt.UTC)
    repo.now = t0
    ids: list[str] = [""] * len(w.titles)
    for chunk in np.array_split(order, 6):
        for i in chunk:
            at = dt.datetime.fromtimestamp(float(hours[i]) * 3600, tz=dt.UTC)
            # time ties arrive in fixture order, as in the batch eval (ids are random)
            aid = add(repo, f"{i}:{w.titles[i]}", f"src{i}", (t0 - at).total_seconds() / 60 - i * 1e-5)
            repo.articles[aid]["embedding"] = vecs[i].astype(np.float16).astype(np.float32)
            ids[i] = aid
        run_cluster(repo, Settings(), now=t0)
    pred = np.array([hash(repo.articles[a]["story_id"]) for a in ids])
    m = w.scored
    got = cluster_scores(pred[m], gold_labels(len(ids), w.groups)[m]).pair_f1
    want = json.loads(BASELINE_PATH.read_text())["windows"]["G2"]["pair_f1"]
    print(f"incremental G2 pairwise F1 {got:.4f} vs batch {want:.4f}")
    assert abs(got - want) < 0.02, (got, want)
