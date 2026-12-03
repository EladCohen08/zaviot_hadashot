"""The committed eval fixture: two hand-labelled windows of real headlines, 251 labelled pairs, and their
bge-m3 vectors (float16, the same precision as the `halfvec` column in production).

Files in `evaluation/data/`:
- `gold.json`   windows (articles + gold story groups) and labelled pairs; provenance in data/README.md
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
from zaviot_pipeline.text import embedding_text

DATA = Path(str(resources.files("zaviot_pipeline.evaluation") / "data"))
GOLD_PATH = DATA / "gold.json"
VECTORS_PATH = DATA / "vectors.npz"
BASELINE_PATH = DATA / "baseline.json"


@dataclass(frozen=True)
class Window:
    name: str
    description: str
    titles: list[str]
    hours: npt.NDArray[np.float64]  # epoch hours
    groups: list[list[int]]


@dataclass(frozen=True)
class Pair:
    a: str
    b: str
    label: int


@dataclass(frozen=True)
class Fixture:
    windows: list[Window]
    pairs: list[Pair]

    def all_texts(self) -> list[str]:
        out = [t for w in self.windows for t in w.titles]
        out += [x for p in self.pairs for x in (p.a, p.b)]
        return out


def text_key(text: str) -> str:
    return hashlib.sha1(embedding_text(text).encode("utf-8")).hexdigest()


def load_fixture(path: Path = GOLD_PATH) -> Fixture:
    raw = json.loads(path.read_text(encoding="utf-8"))
    windows = [
        Window(
            name=w["name"],
            description=w["description"],
            titles=[a["title"] for a in w["articles"]],
            hours=np.array([dt.datetime.fromisoformat(a["t"]).timestamp() / 3600 for a in w["articles"]]),
            groups=w["groups"],
        )
        for w in raw["windows"]
    ]
    pairs = [Pair(p["a"], p["b"], int(p["label"])) for p in raw["pairs"]]
    return Fixture(windows, pairs)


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
