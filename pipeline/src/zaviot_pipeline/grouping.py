"""Story grouping: a learned same-story probability for article pairs, then average-linkage clustering
of every article of the last `window_hours`, re-decided on each run.

1. Candidate pairs: each article's k nearest neighbours by title-vector cosine and by character n-gram
   TF-IDF cosine of title + lead (union, both directions, at most `window_hours` apart). Other pairs
   count as 0.
2. Pair features: title cosine, TF-IDF cosine, shared / conflicting numbers, log time gap, same outlet,
   both have a lead. A logistic regression trained on the dev windows of the gold set
   (`evaluation/train_grouping.py`) turns them into a probability.
3. Average linkage on that sparse graph: merge the two groups with the highest mean pair probability
   (missing pairs = 0) while it is >= `tau`. Exact UPGMA on the graph, O(E log E).

Research, the alternatives measured and the numbers: docs/clustering.md. The same functions run in
production (`stages.cluster`) and in the eval (`zaviot-eval`), so CI guards the code that groups real
articles.
"""

from __future__ import annotations

import heapq
import json
import re
from collections.abc import Sequence
from dataclasses import dataclass
from importlib import resources
from pathlib import Path

import numpy as np
import numpy.typing as npt
import scipy.sparse as sp
from sklearn.feature_extraction.text import TfidfVectorizer

from zaviot_pipeline.text import collapse_ws

F32 = npt.NDArray[np.float32]
I64 = npt.NDArray[np.int64]
MODEL_PATH = Path(str(resources.files("zaviot_pipeline") / "grouping_model.json"))
LEAD_CHARS = 300  # the lead's first sentences carry the development; the rest adds noise
FEATURES = ("cos_title", "tfidf", "num_shared", "num_conflict", "log_dt", "same_source", "both_lead")


@dataclass(frozen=True, slots=True)
class GroupArticle:
    """One article of the grouping window. `vector` is the unit title embedding; `hours` is epoch hours."""

    id: str
    title: str
    lead: str | None
    hours: float
    source: str
    vector: F32


@dataclass(frozen=True)
class PairModel:
    """Logistic regression on standardised pair features, plus the clustering parameters it was tuned with."""

    mean: npt.NDArray[np.float64]
    scale: npt.NDArray[np.float64]
    coef: npt.NDArray[np.float64]
    intercept: float
    tau: float  # stop merging when the best mean pair probability is below this
    k: int  # neighbours per article and per signal
    meta: dict[str, object]  # how it was trained (windows, pairs, dev scores)

    def proba(self, x: npt.NDArray[np.float64]) -> npt.NDArray[np.float64]:
        z = ((x - self.mean) / self.scale) @ self.coef + self.intercept
        return 1.0 / (1.0 + np.exp(-z))

    def to_json(self) -> str:
        d = {
            "features": list(FEATURES),
            "mean": self.mean.tolist(),
            "scale": self.scale.tolist(),
            "coef": self.coef.tolist(),
            "intercept": self.intercept,
            "tau": self.tau,
            "k": self.k,
            "meta": self.meta,
        }
        return json.dumps(d, indent=1) + "\n"

    @classmethod
    def load(cls, path: Path = MODEL_PATH) -> PairModel:
        d = json.loads(path.read_text(encoding="utf-8"))
        if tuple(d["features"]) != FEATURES:
            raise ValueError(f"{path}: model features {d['features']} != code features {FEATURES}")
        return cls(
            mean=np.asarray(d["mean"], dtype=np.float64),
            scale=np.asarray(d["scale"], dtype=np.float64),
            coef=np.asarray(d["coef"], dtype=np.float64),
            intercept=float(d["intercept"]),
            tau=float(d["tau"]),
            k=int(d["k"]),
            meta=dict(d.get("meta", {})),
        )


# ---------------------------------------------------------------------------------------------- text signals
_NUM = re.compile(r"(?<![\d.,])(\d{1,3}(?:,\d{3})+|\d+(?:\.\d+)?)(?![\d])")
_YEAR = re.compile(r"(19|20)\d\d")


def grouping_text(title: str, lead: str | None) -> str:
    """Headline plus the start of the lead: what TF-IDF and the number features read."""
    lead = collapse_ws(lead or "")[:LEAD_CHARS]
    return collapse_ws(title) + (". " + lead if lead else "")


def numbers(text: str) -> set[str]:
    """Numbers that identify a fact (casualties, sums, scores, votes): 2+ digits, not a year."""
    out = set()
    for m in _NUM.findall(text):
        v = m.replace(",", "")
        if len(v.split(".")[0]) < 2 or _YEAR.fullmatch(v):
            continue
        out.add(v)
    return out


def _incidence(sets: Sequence[set[str]]) -> sp.csr_matrix:
    vocab: dict[str, int] = {}
    rows: list[int] = []
    cols: list[int] = []
    for r, st in enumerate(sets):
        for x in st:
            rows.append(r)
            cols.append(vocab.setdefault(x, len(vocab)))
    return sp.csr_matrix((np.ones(len(rows)), (rows, cols)), shape=(len(sets), max(len(vocab), 1)))


@dataclass(frozen=True)
class Signals:
    """Per-window signals the pair features are read from."""

    V: F32  # unit title vectors [n, d]
    T: sp.csr_matrix  # L2-normalised TF-IDF rows [n, vocab]
    N: sp.csr_matrix  # number incidence [n, numbers]
    hours: npt.NDArray[np.float64]
    source: npt.NDArray[np.int64]
    has_lead: npt.NDArray[np.bool_]

    @classmethod
    def of(cls, arts: Sequence[GroupArticle]) -> Signals:
        texts = [grouping_text(a.title, a.lead) for a in arts]
        tfidf = TfidfVectorizer(analyzer="char_wb", ngram_range=(3, 5), sublinear_tf=True, min_df=1)
        src = {s: k for k, s in enumerate(sorted({a.source for a in arts}))}
        return cls(
            V=np.stack([a.vector for a in arts]).astype(np.float32),
            T=sp.csr_matrix(tfidf.fit_transform(texts)),
            N=_incidence([numbers(t) for t in texts]),
            hours=np.array([a.hours for a in arts], dtype=np.float64),
            source=np.array([src[a.source] for a in arts], dtype=np.int64),
            has_lead=np.array([bool(a.lead and a.lead.strip()) for a in arts]),
        )


# ---------------------------------------------------------------------------------------------- pairs
def _top_k(sim_rows: npt.NDArray[np.float64], k: int) -> I64:
    k = min(k, sim_rows.shape[1] - 1)
    return np.argpartition(-sim_rows, k, axis=1)[:, :k]


def candidate_pairs(s: Signals, k: int, window_hours: float, chunk: int = 1024) -> tuple[I64, I64]:
    """Union of each article's top-k neighbours by title cosine and by TF-IDF cosine, within the time window.
    Returned as unique (i < j) pairs. Memory O(chunk * n)."""
    n = len(s.hours)
    if n < 2:
        return np.zeros(0, np.int64), np.zeros(0, np.int64)
    keys: list[I64] = []
    for lo in range(0, n, chunk):
        hi = min(n, lo + chunk)
        rows = np.arange(lo, hi)
        far = np.abs(s.hours[rows, None] - s.hours[None, :]) > window_hours
        for sim in (s.V[lo:hi] @ s.V.T, (s.T[lo:hi] @ s.T.T).toarray()):
            sim = sim.astype(np.float64)
            sim[far] = -np.inf
            sim[np.arange(hi - lo), rows] = -np.inf
            top = _top_k(sim, k)
            i = np.repeat(rows, top.shape[1])
            j = top.ravel()
            ok = np.isfinite(sim[i - lo, j])
            a, b = np.minimum(i[ok], j[ok]), np.maximum(i[ok], j[ok])
            keys.append(a * n + b)
    u = np.unique(np.concatenate(keys)) if keys else np.zeros(0, np.int64)
    return u // n, u % n


def _row_dots(a: F32 | sp.csr_matrix, ii: I64, jj: I64, chunk: int) -> npt.NDArray[np.float64]:
    """a[ii[k]] . a[jj[k]] for every pair, a chunk of pairs at a time (gathering all rows at once of a
    7,000-article window would take ~3 GB)."""
    out = np.empty(len(ii), dtype=np.float64)
    for lo in range(0, len(ii), chunk):
        x, y = ii[lo : lo + chunk], jj[lo : lo + chunk]
        if isinstance(a, sp.csr_matrix):
            out[lo : lo + len(x)] = np.asarray(a[x].multiply(a[y]).sum(axis=1)).ravel()
        else:
            out[lo : lo + len(x)] = np.einsum("ij,ij->i", a[x], a[y])
    return out


def pair_features(s: Signals, ii: I64, jj: I64, chunk: int = 8192) -> npt.NDArray[np.float64]:
    cos = _row_dots(s.V, ii, jj, chunk)
    tf = _row_dots(s.T, ii, jj, chunk)
    size = np.asarray(s.N.sum(axis=1)).ravel()
    shared = _row_dots(s.N, ii, jj, chunk)
    conflict = ((size[ii] > 0) & (size[jj] > 0) & (shared == 0)).astype(np.float64)
    dt = np.log1p(np.abs(s.hours[ii] - s.hours[jj]))
    same = (s.source[ii] == s.source[jj]).astype(np.float64)
    both = (s.has_lead[ii] & s.has_lead[jj]).astype(np.float64)
    return np.column_stack([cos, tf, shared, conflict, dt, same, both])


# ---------------------------------------------------------------------------------------------- clustering
def average_link(n: int, ii: I64, jj: I64, p: npt.NDArray[np.float64], tau: float) -> I64:
    """UPGMA on a sparse similarity graph (missing pairs = 0): merge the pair of groups with the highest mean
    similarity while it is >= tau. Equal to scipy average linkage on 1 - P cut at 1 - tau."""
    adj: list[dict[int, float]] = [{} for _ in range(n)]
    for a, b, v in zip(ii.tolist(), jj.tolist(), p.tolist(), strict=True):
        if a != b and v > 0:
            adj[a][b] = adj[a].get(b, 0.0) + v
            adj[b][a] = adj[b].get(a, 0.0) + v
    size = [1] * n
    ver = [0] * n
    alive = [True] * n
    parent = list(range(n))
    heap = [(-v, a, b, 0, 0) for a in range(n) for b, v in adj[a].items() if a < b and v >= tau]
    heapq.heapify(heap)
    while heap:
        neg, a, b, va, vb = heapq.heappop(heap)
        if -neg < tau:
            break
        if not (alive[a] and alive[b]) or ver[a] != va or ver[b] != vb:
            continue  # stale entry: one side merged since it was pushed
        if len(adj[a]) < len(adj[b]):
            a, b = b, a  # fold the smaller adjacency into the larger
        alive[b] = False
        parent[b] = a
        adj[a].pop(b, None)
        for c, v in adj[b].items():
            if c != a:
                adj[a][c] = adj[a].get(c, 0.0) + v
                del adj[c][b]
                adj[c][a] = adj[a][c]
        adj[b] = {}
        size[a] += size[b]
        ver[a] += 1
        for c, v in adj[a].items():
            avg = v / (size[a] * size[c])
            if avg >= tau:
                x, y = min(a, c), max(a, c)
                heapq.heappush(heap, (-avg, x, y, ver[x], ver[y]))

    def root(x: int) -> int:
        while parent[x] != x:
            parent[x] = parent[parent[x]]
            x = parent[x]
        return x

    roots = np.array([root(i) for i in range(n)], dtype=np.int64)
    return np.unique(roots, return_inverse=True)[1].astype(np.int64)


@dataclass(frozen=True)
class Grouping:
    labels: I64  # story label per article (0..n_groups-1)
    n_pairs: int  # candidate pairs scored


def score_pairs(
    arts: Sequence[GroupArticle], model: PairModel, window_hours: float
) -> tuple[I64, I64, npt.NDArray[np.float64]]:
    """Candidate pairs (i < j) and their same-story probability."""
    if len(arts) < 2:
        return np.zeros(0, np.int64), np.zeros(0, np.int64), np.zeros(0)
    s = Signals.of(arts)
    ii, jj = candidate_pairs(s, model.k, window_hours)
    return ii, jj, model.proba(pair_features(s, ii, jj))


def group(
    arts: Sequence[GroupArticle], model: PairModel, *, window_hours: float, tau: float | None = None
) -> Grouping:
    """Story label per article. `tau` overrides the model's merge threshold."""
    n = len(arts)
    ii, jj, p = score_pairs(arts, model, window_hours)
    lab = average_link(n, ii, jj, p, model.tau if tau is None else tau)
    return Grouping(lab, len(ii))


def similarity_to_rest(labels: I64, vectors: F32) -> list[float | None]:
    """Each article's title cosine to the mean of the other articles of its group (None when alone): how
    close it is to the story it is in, on the same scale as before (the site fades weak matches)."""
    n_groups = int(labels.max()) + 1 if len(labels) else 0
    sums = np.zeros((n_groups, vectors.shape[1]), dtype=np.float64)
    np.add.at(sums, labels, vectors.astype(np.float64))
    sizes = np.bincount(labels, minlength=n_groups)
    rest = sums[labels] - vectors
    norm = np.linalg.norm(rest, axis=1)
    cos = np.einsum("ij,ij->i", rest, vectors) / np.where(norm > 0, norm, 1.0)
    return [float(c) if sizes[g] > 1 else None for g, c in zip(labels.tolist(), cos.tolist(), strict=True)]


def carry_story_ids(labels: I64, current: Sequence[str | None]) -> list[str | None]:
    """Story id per new group: each group takes the existing story most of its articles are in, one group per
    story, biggest overlaps first; groups left over get None (a new story)."""
    overlap: dict[tuple[int, str], int] = {}
    for g, sid in zip(labels.tolist(), current, strict=True):
        if sid is not None:
            overlap[(g, sid)] = overlap.get((g, sid), 0) + 1
    out: list[str | None] = [None] * (int(labels.max()) + 1 if len(labels) else 0)
    taken: set[str] = set()
    for (g, sid), _ in sorted(overlap.items(), key=lambda kv: (-kv[1], kv[0][0], kv[0][1])):
        if out[g] is None and sid not in taken:
            out[g] = sid
            taken.add(sid)
    return out
