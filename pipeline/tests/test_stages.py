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
from zaviot_pipeline.grouping import FEATURES, PairModel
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


def settings() -> Settings:
    return Settings(window_hours=72)


def cos_model(threshold: float = 0.8, tau: float = 0.4) -> PairModel:
    """A pair model that reads only title cosine: probability > 0.5 exactly when cosine > threshold."""
    coef = np.zeros(len(FEATURES))
    coef[FEATURES.index("cos_title")] = 50.0
    return PairModel(
        mean=np.zeros(len(FEATURES)),
        scale=np.ones(len(FEATURES)),
        coef=coef,
        intercept=-50.0 * threshold,
        tau=tau,
        k=20,
        meta={},
    )


def test_embed_then_cluster_groups_by_story() -> None:
    repo = FakeRepository()
    repo.now = NOW
    a1 = add(repo, "iran: missiles at the north", "ynet", 50)
    a2 = add(repo, "iran: sirens in Haifa", "walla", 40)
    a3 = add(repo, "budget: vote tonight", "ynet", 30)
    assert run_embed(repo, FakeEmbedder(), settings())["embedded"] == 3
    counts = run_cluster(repo, settings(), now=NOW, model=cos_model())
    assert counts == {
        "clustered": 3,
        "joined_existing": 0,
        "moved": 0,
        "stories_new": 2,
        "stories_grown": 0,
        "window": 3,
        "pairs": 3,
    }
    s_iran = repo.articles[a1]["story_id"]
    assert repo.articles[a2]["story_id"] == s_iran != repo.articles[a3]["story_id"]
    story = repo.stories[s_iran]
    assert story["title"] == "iran: missiles at the north"  # first article's headline until summarised
    assert story["summary_stale"] is True  # 2 outlets -> needs a summary
    assert repo.stories[repo.articles[a3]["story_id"]]["summary_stale"] is False  # one outlet: not shown

    # idempotent: nothing left to do
    assert run_embed(repo, FakeEmbedder(), settings())["embedded"] == 0
    assert run_cluster(repo, settings(), now=NOW, model=cos_model())["clustered"] == 0

    # a later run: the new article joins the story stored in the "DB"
    a4 = add(repo, "iran: interceptions over Galilee", "maariv", 5)
    run_embed(repo, FakeEmbedder(), settings())
    counts = run_cluster(repo, settings(), now=NOW, model=cos_model())
    assert (counts["clustered"], counts["joined_existing"], counts["moved"]) == (1, 1, 0)
    assert repo.articles[a4]["story_id"] == s_iran
    assert repo.articles[a4]["story_similarity"] > 0.9  # title cosine to the rest of the story
    assert repo.articles[a3]["story_similarity"] is None  # alone in its story
    assert len(repo.stories) == 2
    assert repo.stories[s_iran]["article_count"] == 3


def test_a_later_article_can_merge_two_stories() -> None:
    """a and b are too far apart to be one story; c, close to both, arrives later and joins them: one of the
    two stories keeps its id, the other's article moves and the emptied story is counted at 0."""
    repo = FakeRepository()
    repo.now = NOW
    vec = {"a": [1.0, 0.0], "b": [0.6, 0.8], "c": [0.894, 0.447]}  # cos(a, b) 0.6; c is 0.89 to both
    ids = {}
    for k, minutes in (("a", 50), ("b", 40)):
        ids[k] = add(repo, f"{k}: x", "ynet" if k == "a" else "walla", minutes)
        repo.articles[ids[k]]["embedding"] = np.array(vec[k], dtype=np.float32)
    run_cluster(repo, settings(), now=NOW, model=cos_model())
    sa, sb = repo.articles[ids["a"]]["story_id"], repo.articles[ids["b"]]["story_id"]
    assert sa != sb

    ids["c"] = add(repo, "c: x", "maariv", 5)
    repo.articles[ids["c"]]["embedding"] = np.array(vec["c"], dtype=np.float32)
    counts = run_cluster(repo, settings(), now=NOW, model=cos_model())
    assert (counts["clustered"], counts["moved"], counts["stories_new"]) == (1, 1, 0)
    story = {repo.articles[i]["story_id"] for i in ids.values()}
    assert len(story) == 1
    assert story <= {sa, sb}
    (gone,) = {sa, sb} - story
    assert repo.stories[gone]["article_count"] == 0
    assert repo.stories[story.pop()]["article_count"] == 3


def test_articles_outside_the_window_keep_their_story() -> None:
    repo = FakeRepository()
    repo.now = NOW
    old = add(repo, "iran: missiles", "ynet", 80 * 60)  # 80 h ago
    run_embed(repo, FakeEmbedder(), settings())
    run_cluster(repo, settings(), now=NOW - dt.timedelta(hours=79), model=cos_model())
    s_old = repo.articles[old]["story_id"]
    new = add(repo, "iran: sirens", "walla", 5)
    run_embed(repo, FakeEmbedder(), settings())
    counts = run_cluster(repo, settings(), now=NOW, model=cos_model())
    assert counts["window"] == 1  # the old article is not re-grouped
    assert repo.articles[old]["story_id"] == s_old != repo.articles[new]["story_id"]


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
        run_cluster(repo, settings(), now=NOW, model=cos_model())
    assert repo.articles[aid]["story_id"] is None
    assert repo.stories == {}
    repo.fail_on = None
    assert run_cluster(repo, settings(), now=NOW, model=cos_model())["clustered"] == 1  # the next run resumes


def test_incremental_runs_match_the_batch_eval() -> None:
    """G2's 443 real articles (outlet, title, lead, time, float16 vector) through the cluster stage in 6
    runs with the shipped model: the last run re-groups the whole window, so it must score exactly like the
    one-shot eval."""
    fx = load_fixture()
    w = next(x for x in fx.windows if x.name == "G2")
    vecs = VectorStore.from_npz().get(w.titles)
    hours = w.hours
    order = np.argsort(hours, kind="stable")
    repo = FakeRepository()
    t0 = dt.datetime.fromtimestamp(float(hours.max()) * 3600, tz=dt.UTC)
    repo.now = t0
    ids: list[str] = [""] * len(w.articles)
    for chunk in np.array_split(order, 6):
        for i in chunk:
            a = w.articles[i]
            at = dt.datetime.fromtimestamp(a.hours * 3600, tz=dt.UTC)
            aid = add(repo, a.title, a.source, (t0 - at).total_seconds() / 60)
            repo.articles[aid]["embedding"] = vecs[i]
            repo.articles[aid]["lead"] = a.lead
            ids[i] = aid
        run_cluster(repo, Settings(), now=t0)
    pred = np.array([hash(repo.articles[a]["story_id"]) for a in ids])
    m = w.scored
    got = cluster_scores(pred[m], gold_labels(len(ids), w.groups)[m]).pair_f1
    want = json.loads(BASELINE_PATH.read_text())["windows"]["G2"]["pair_f1"]
    print(f"incremental G2 pairwise F1 {got:.4f} vs batch {want:.4f}")
    assert abs(got - want) < 1e-9, (got, want)
