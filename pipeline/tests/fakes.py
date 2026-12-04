"""Test doubles for the pipeline's protocols."""

from __future__ import annotations

import copy
import datetime as dt
import hashlib
from collections.abc import Generator, Sequence
from contextlib import contextmanager
from typing import Any

import numpy as np

from zaviot_pipeline.embedder import EmbeddingError, Vectors, check_vectors
from zaviot_pipeline.ingest.models import Feed, FetchResult, Item, Topic
from zaviot_pipeline.ingest.pages import PageInfo, PageTarget
from zaviot_pipeline.ingest.prepare import SourceRow, new_id
from zaviot_pipeline.ingest.syndication import LeadRow
from zaviot_pipeline.ingest.urls import is_google_news
from zaviot_pipeline.repository import ClusterArticle, Membership, StoredArticles, StoryWrite
from zaviot_pipeline.summarizer import TOPIC_KEY, StoryInput, SummaryArticle, SummaryError
from zaviot_pipeline.text import embedding_text, title_key


class FakeEmbedder:
    """Deterministic: texts sharing a `topic:` prefix land close together; others are near-orthogonal."""

    def __init__(self, dim: int = 16, *, fail: bool = False) -> None:
        self._dim = dim
        self.fail = fail
        self.calls: list[list[str]] = []

    @property
    def dim(self) -> int:
        return self._dim

    def _vec(self, seed_text: str) -> np.ndarray:
        seed = int.from_bytes(hashlib.sha1(seed_text.encode()).digest()[:8], "little")
        return np.random.default_rng(seed).normal(size=self._dim)

    def embed(self, texts: Sequence[str]) -> Vectors:
        self.calls.append(list(texts))
        if self.fail:
            raise EmbeddingError("fake model is down")
        rows = []
        for t in texts:
            t = embedding_text(t)
            topic = t.split(":", 1)[0] if ":" in t else t
            rows.append(self._vec(topic) + 0.05 * self._vec(t))
        return check_vectors(np.array(rows).reshape(len(texts), self._dim), len(texts), self._dim)


class FakeRepository:
    """In-memory `Repository` with the same dedupe rules as the SQL one. `fail_on` raises inside a stage."""

    def __init__(self, feeds: list[Feed] | None = None, sources: list[SourceRow] | None = None) -> None:
        self.feeds = feeds or []
        self.sources = list(sources or [])
        self.articles: dict[str, dict[str, Any]] = {}
        self.stories: dict[str, dict[str, Any]] = {}
        self.now = dt.datetime.now(dt.UTC)
        self.leans: dict[str, str] = {}
        self.runs: dict[str, dict[str, Any]] = {}
        self.locked = False
        self.fetches: list[FetchResult] = []
        self.transactions = 0
        self.fail_on: str | None = None

    @contextmanager
    def transaction(self) -> Generator[None]:
        snapshot = copy.deepcopy((self.sources, self.articles, self.fetches, self.stories))
        try:
            yield
        except BaseException:
            self.sources, self.articles, self.fetches, self.stories = snapshot
            raise
        self.transactions += 1

    def _maybe_fail(self, name: str) -> None:
        if self.fail_on == name:
            raise RuntimeError(f"injected failure in {name}")

    def load_feeds(self) -> list[Feed]:
        return list(self.feeds)

    def load_sources(self) -> list[SourceRow]:
        return list(self.sources)

    def create_sources(self, rows: Sequence[SourceRow]) -> None:
        self.sources += rows

    def store_articles(self, items: Sequence[Item]) -> StoredArticles:
        self._maybe_fail("store_articles")
        inserted: list[tuple[str, Item]] = []
        upgraded = 0
        urls = {a["url"] for a in self.articles.values()}
        for it in items:
            key = (it.source_id, title_key(it.title))
            same = [a for a in self.articles.values() if (a["source_id"], a["title_norm"]) == key]
            if it.url in urls:
                continue
            if same:
                if is_google_news(same[0]["url"]) and not is_google_news(it.url):
                    same[0]["url"] = it.url
                    urls.add(it.url)
                    upgraded += 1
                continue
            aid = new_id()
            self.articles[aid] = {
                "id": aid,
                "url": it.url,
                "title": it.title,
                "title_norm": key[1],
                "source_id": it.source_id,
                "image_url": it.image_url,
                "kind": it.kind,
                "topic": it.topic,
                "published_at": it.published_at,
                "ingested_at": self.now,
                "embedding": None,
                "story_id": None,
                "story_similarity": None,
            }
            urls.add(it.url)
            inserted.append((aid, it))
        return StoredArticles(inserted, upgraded, len(items) - len(inserted) - upgraded)

    def record_fetches(self, results: Sequence[FetchResult]) -> None:
        self.fetches += results

    def articles_to_read(self, ingested_since: dt.datetime, limit: int) -> list[PageTarget]:
        rows = [
            a
            for a in self.articles.values()
            if "page_fetched_at" not in a
            and not is_google_news(a["url"])
            and a["ingested_at"] >= ingested_since
        ]
        rows.sort(key=lambda a: (a["ingested_at"], a["id"]), reverse=True)
        return [
            PageTarget(a["id"], a["url"], a["title"], a["source_id"], a["published_at"] or a["ingested_at"])
            for a in rows[:limit]
        ]

    def save_pages(self, infos: dict[str, PageInfo]) -> None:
        for aid, i in infos.items():
            a = self.articles[aid]
            a["page_fetched_at"] = self.now
            a["lead"] = i.lead or a.get("lead")
            a["image_url"] = a["image_url"] or i.image_url
            a["paywalled"] = i.paywalled

    def recent_leads(self, since: dt.datetime) -> list[LeadRow]:
        return [
            LeadRow(a["id"], a["source_id"], a["lead"], a["published_at"] or a["ingested_at"])
            for a in self.articles.values()
            if a.get("lead") and a["ingested_at"] >= since
        ]

    def mark_syndicated(self, copies: dict[str, str]) -> None:
        for copy_id, orig in copies.items():
            self.articles[copy_id].setdefault("syndicated_of_id", orig)

    # --- embed
    def articles_to_embed(
        self, since: dt.datetime, ingested_since: dt.datetime, limit: int
    ) -> list[tuple[str, str]]:
        todo = [
            a
            for a in self.articles.values()
            if a["embedding"] is None
            and ((a["published_at"] or a["ingested_at"]) >= since or a["ingested_at"] >= ingested_since)
        ]
        todo.sort(key=lambda a: a["id"])
        todo.sort(key=lambda a: a["published_at"] or a["ingested_at"], reverse=True)
        return [(a["id"], a["title"]) for a in todo[:limit]]

    def save_embeddings(self, ids: Sequence[str], vectors: np.ndarray, model: str) -> None:
        self._maybe_fail("save_embeddings")
        for aid, v in zip(ids, vectors, strict=True):
            self.articles[aid]["embedding"] = v.astype(np.float16).astype(np.float32)  # halfvec precision
            self.articles[aid]["embedding_model"] = model

    # --- cluster
    def articles_to_group(
        self, since: dt.datetime, unassigned_since: dt.datetime, limit: int, until: dt.datetime | None = None
    ) -> list[ClusterArticle]:
        def at(a: dict[str, Any]) -> dt.datetime:
            return a["published_at"] or a["ingested_at"]

        rows = [
            a
            for a in self.articles.values()
            if a["embedding"] is not None
            and (at(a) >= since or (a["story_id"] is None and a["ingested_at"] >= unassigned_since))
            and (until is None or at(a) <= until)
        ]
        rows.sort(key=lambda a: (at(a), a["id"]))
        return [
            ClusterArticle(
                a["id"],
                a["title"],
                a.get("lead"),
                a["source_id"],
                at(a),
                a["topic"],
                a["story_id"],
                a["embedding"],
            )
            for a in rows[-limit:]
        ]

    def save_clusters(self, stories: Sequence[StoryWrite], members: Sequence[Membership]) -> None:
        self._maybe_fail("save_clusters")
        for s in stories:
            if s.created:
                self.stories[s.id] = {
                    "id": s.id,
                    "title": s.title,
                    "topic": s.topic,
                    "summary": None,
                    "summary_article_count": 0,
                    "summary_stale": False,
                    "last_activity_at": s.last_activity_at,
                }
            else:
                row = self.stories[s.id]
                row["last_activity_at"] = max(row["last_activity_at"], s.last_activity_at)
        touched = {s.id for s in stories} | {m.story_id for m in members}
        for m in members:
            a = self.articles[m.article_id]
            if a["story_id"] is not None:
                touched.add(a["story_id"])
            a["story_id"], a["story_similarity"] = m.story_id, m.similarity
        for sid in sorted(touched):
            row = self.stories[sid]
            arts = [a for a in self.articles.values() if a["story_id"] == sid]
            row["article_count"] = len(arts)
            row["source_count"] = len({a["source_id"] for a in arts})
            if arts:
                row["last_activity_at"] = max(a["published_at"] or a["ingested_at"] for a in arts)
            changed = row["summary"] is None or abs(row["article_count"] - row["summary_article_count"]) >= 3
            row["summary_stale"] = row["summary_stale"] or (row["source_count"] >= 2 and changed)

    # --- storage
    def prune(
        self,
        settled_at: dt.datetime,
        settled_ingested: dt.datetime,
        archive_before: dt.datetime | None,
        runs_before: dt.datetime,
    ) -> dict[str, int]:
        def at(a: dict[str, Any]) -> dt.datetime:
            return a["published_at"] or a["ingested_at"]

        def settled(a: dict[str, Any]) -> bool:
            return at(a) < settled_at and a["ingested_at"] < settled_ingested

        def unshown(a: dict[str, Any]) -> bool:
            s = self.stories.get(a["story_id"]) if a["story_id"] else None
            return s is None or (s.get("source_count", 0) < 2 and s["last_activity_at"] < settled_at)

        gone = [aid for aid, a in self.articles.items() if settled(a) and unshown(a)]
        for aid in gone:
            del self.articles[aid]
        alive = {a["story_id"] for a in self.articles.values()}
        empty = [
            sid
            for sid, s in self.stories.items()
            if s.get("source_count", 0) < 2 and s["last_activity_at"] < settled_at and sid not in alive
        ]
        for sid in empty:
            del self.stories[sid]

        def quiet(a: dict[str, Any]) -> bool:
            s = self.stories.get(a["story_id"]) if a["story_id"] else None
            return s is None or s["last_activity_at"] < settled_at

        slim = [a for a in self.articles.values() if settled(a) and quiet(a) and a["embedding"] is not None]
        for a in slim:
            a["embedding"] = a["lead"] = a["description"] = None
        archived = 0
        if archive_before is not None:
            old = [aid for aid, a in self.articles.items() if at(a) < archive_before]
            archived = len(old)
            for aid in old:
                del self.articles[aid]
            alive = {a["story_id"] for a in self.articles.values()}
            for sid in [sid for sid, s in self.stories.items() if s["last_activity_at"] < archive_before]:
                if sid not in alive:
                    del self.stories[sid]
        return {
            "pruned_unshown": len(gone),
            "pruned_slimmed": len(slim),
            "pruned_stories": len(empty),
            "pruned_archive": archived,
            "pruned_runs": 0,
        }

    # --- summarize
    def stories_to_summarize(self, active_since: dt.datetime, limit: int) -> list[StoryInput]:
        rows = [
            s
            for s in self.stories.values()
            if s["summary_stale"] and s.get("source_count", 0) >= 2 and s["last_activity_at"] >= active_since
        ]
        rows.sort(key=lambda s: (-s["source_count"], -s["last_activity_at"].timestamp(), s["id"]))
        out = []
        for s in rows[:limit]:
            arts = [a for a in self.articles.values() if a["story_id"] == s["id"]]
            out.append(
                StoryInput(
                    s["id"],
                    [
                        SummaryArticle(
                            a["id"],
                            a["source_id"],
                            a["source_id"],
                            self.leans.get(a["source_id"]),
                            a["title"],
                            None,
                        )
                        for a in arts
                    ],
                )
            )
        return out

    def save_summaries(self, summaries: dict[str, dict[str, Any]]) -> None:
        for sid, summary in summaries.items():
            s = self.stories[sid]
            s.update(
                summary={k: v for k, v in summary.items() if k != TOPIC_KEY},
                title=summary["title"],
                summary_stale=False,
            )
            if summary.get(TOPIC_KEY):
                s["topic"] = Topic(summary[TOPIC_KEY])
            s["summary_article_count"] = s["article_count"]

    # --- runs
    def try_lock(self) -> bool:
        if self.locked:
            return False
        self.locked = True
        return True

    def unlock(self) -> None:
        self.locked = False

    def start_run(self, trigger: str, git_sha: str | None) -> str:
        rid = new_id()
        self.runs[rid] = {"status": "RUNNING", "trigger": trigger, "git_sha": git_sha}
        return rid

    def finish_run(self, run_id: str, status: str, counts: dict[str, int], error: str | None) -> None:
        self.runs[run_id].update(status=status, counts=counts, error=error)


class FakeSummarizer:
    """Cites every article in one bullet; `fail_with` raises that error instead."""

    model = "fake-llm"

    def __init__(self, fail_with: SummaryError | None = None) -> None:
        self.fail_with = fail_with
        self.calls: list[str] = []

    def summarize(self, story: StoryInput) -> dict[str, Any]:
        self.calls.append(story.story_id)
        if self.fail_with:
            raise self.fail_with
        return {
            "version": 1,
            "title": f"neutral: {story.articles[0].title}",
            "bullets": [{"text": "fact", "article_ids": [a.id for a in story.articles]}],
            "framing": [],
            "model": self.model,
            TOPIC_KEY: "SECURITY",
        }
