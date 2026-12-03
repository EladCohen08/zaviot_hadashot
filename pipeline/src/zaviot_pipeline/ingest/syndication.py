"""Syndicated copies: the same text published by two outlets (agency copy, group sister sites such as Maariv /
Walla, ynet / Calcalist). Detected on the lead: Jaccard similarity of word 3-gram shingles. At our volume (a
few thousand leads in 72 h) an exact pairwise pass costs milliseconds, so no MinHash index is needed.

The later one gets `syndicated_of_id` = the earliest other-outlet article with the same text. It stays
that outlet's article (the outlet chose to run it); story grouping and coverage counts decide what to do."""

from __future__ import annotations

import datetime as dt
import zlib
from collections.abc import Sequence
from dataclasses import dataclass

from zaviot_pipeline.text import title_key

SHINGLE = 3
MIN_WORDS = 40  # shorter leads share too much boilerplate to compare
SYNDICATED_JACCARD = 0.5


@dataclass(frozen=True, slots=True)
class LeadRow:
    id: str
    source_id: str
    lead: str
    at: dt.datetime


def shingles(text: str, k: int = SHINGLE) -> frozenset[int]:
    words = title_key(text).split()
    if len(words) < MIN_WORDS:
        return frozenset()
    return frozenset(zlib.crc32(" ".join(words[i : i + k]).encode()) for i in range(len(words) - k + 1))


def jaccard(a: frozenset[int], b: frozenset[int]) -> float:
    return len(a & b) / len(a | b) if a and b else 0.0


def find_syndicated(
    new: Sequence[LeadRow], recent: Sequence[LeadRow], *, threshold: float = SYNDICATED_JACCARD
) -> dict[str, str]:
    """copy id -> original id: every article (new, or already stored and matched by a new one) whose text an
    earlier article of another outlet carries. An original read after its copy still marks that copy."""
    pool = {r.id: (r, shingles(r.lead)) for r in [*recent, *new]}
    same: dict[str, set[str]] = {}  # id -> ids of other outlets with the same text
    for r in new:
        mine = pool[r.id][1]
        if not mine:
            continue
        for o, sh in pool.values():
            if o.id != r.id and o.source_id != r.source_id and jaccard(mine, sh) >= threshold:
                same.setdefault(r.id, set()).add(o.id)
                same.setdefault(o.id, set()).add(r.id)
    out: dict[str, str] = {}
    for aid, others in same.items():
        me = pool[aid][0]
        earlier = [pool[o][0] for o in others if (pool[o][0].at, o) < (me.at, aid)]
        if earlier:
            out[aid] = min(earlier, key=lambda o: (o.at, o.id)).id
    return out
