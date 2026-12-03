"""The committed eval fixture: the story-grouping gold set (6 windows, 3,664 real articles) and their bge-m3
title vectors (float16, the same precision as the `halfvec` column in production).

Files in `evaluation/data/`:
- `gold.json`   windows (articles with outlet, time, title, lead; gold stories; unscored roundups and
                non-events) and the labeling agreement; how it was built: data/README.md and
                docs/labeling-guide.md
- `vectors.npz` `keys` (sha1 of the embedded text) and `vecs` (float16 [n, 1024]); rebuilt by
  `zaviot-eval --refresh-vectors`, which runs the production embedder
"""

from __future__ import annotations

import datetime as dt
import hashlib
import json
from dataclasses import dataclass
from importlib import resources
from pathlib import Path

import numpy as np
import numpy.typing as npt

from zaviot_pipeline.embedder import Embedder
from zaviot_pipeline.grouping import GroupArticle
from zaviot_pipeline.text import embedding_text

DATA = Path(str(resources.files("zaviot_pipeline.evaluation") / "data"))
GOLD_PATH = DATA / "gold.json"
VECTORS_PATH = DATA / "vectors.npz"
BASELINE_PATH = DATA / "baseline.json"


@dataclass(frozen=True)
class Article:
    id: str
    source: str  # outlet name
    hours: float  # publication time, epoch hours
    title: str
    lead: str | None  # first 300 chars of the article lead (standfirst), when the page was readable


@dataclass(frozen=True)
class Window:
    name: str
    split: str  # "dev" (may be tuned on) | "test" (report only)
    description: str
    articles: list[Article]
    groups: list[list[int]]  # gold stories (2+ articles); every other article is a singleton
    unscored: dict[int, str]  # roundup / non-event: clustered like any article, left out of scoring

    @property
    def titles(self) -> list[str]:
        return [a.title for a in self.articles]

    @property
    def hours(self) -> npt.NDArray[np.float64]:
        return np.array([a.hours for a in self.articles])

    @property
    def scored(self) -> npt.NDArray[np.bool_]:
        m = np.ones(len(self.articles), dtype=bool)
        m[list(self.unscored)] = False
        return m


@dataclass(frozen=True)
class Fixture:
    windows: list[Window]
    agreement: dict[str, dict[str, float]]  # labeler A vs B before adjudication, per window

    def all_texts(self) -> list[str]:
        return [t for w in self.windows for t in w.titles]


def text_key(text: str) -> str:
    return hashlib.sha1(embedding_text(text).encode("utf-8")).hexdigest()


def _hours(iso: str) -> float:
    return dt.datetime.fromisoformat(iso).timestamp() / 3600


def load_fixture(path: Path = GOLD_PATH) -> Fixture:
    raw = json.loads(path.read_text(encoding="utf-8"))
    windows = [
        Window(
            name=w["name"],
            split=w["split"],
            description=w["description"],
            articles=[
                Article(a["id"], a["source"], _hours(a["t"]), a["title"], a["lead"]) for a in w["articles"]
            ],
            groups=w["stories"],
            unscored={int(k): v for k, v in w["unscored"].items()},
        )
        for w in raw["windows"]
    ]
    return Fixture(windows, raw.get("agreement_before_adjudication", {}))


class VectorStore:
    """Text -> unit vector, from the committed npz or from a live embedder."""

    def __init__(self, table: dict[str, npt.NDArray[np.float32]]) -> None:
        self._table = table

    @classmethod
    def from_npz(cls, path: Path = VECTORS_PATH) -> VectorStore:
        with np.load(path) as z:
            keys = [str(k) for k in z["keys"]]
            vecs = z["vecs"].astype(np.float32)
        vecs /= np.linalg.norm(vecs, axis=1, keepdims=True)
        return cls(dict(zip(keys, vecs, strict=True)))

    @classmethod
    def from_embedder(cls, embedder: Embedder, texts: list[str]) -> VectorStore:
        uniq = sorted({text_key(t): t for t in texts}.items())
        vecs = embedder.embed([t for _, t in uniq])
        return cls({k: v for (k, _), v in zip(uniq, vecs, strict=True)})

    def save_npz(self, path: Path = VECTORS_PATH) -> None:
        keys = sorted(self._table)
        vecs = np.stack([self._table[k] for k in keys]).astype(np.float16)
        np.savez_compressed(path, keys=np.array(keys), vecs=vecs)

    def get(self, texts: list[str]) -> npt.NDArray[np.float32]:
        missing = [t for t in texts if text_key(t) not in self._table]
        if missing:
            raise KeyError(
                f"{len(missing)} fixture texts have no vector (e.g. {missing[0]!r}); "
                "run `uv run zaviot-eval --refresh-vectors`"
            )
        return np.stack([self._table[text_key(t)] for t in texts])


def window_articles(w: Window, store: VectorStore) -> list[GroupArticle]:
    """A window as the grouping input production builds from the database."""
    vecs = store.get(w.titles)
    return [
        GroupArticle(a.id, a.title, a.lead, a.hours, a.source, v)
        for a, v in zip(w.articles, vecs, strict=True)
    ]
