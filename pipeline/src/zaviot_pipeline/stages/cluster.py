"""Stage 3: group the articles of the last `window_hours` into stories (one transaction).

Every run re-groups the whole window with `grouping.group`, the code `zaviot-eval` scores: a learned
same-story probability for candidate article pairs, then average linkage (docs/clustering.md).
Re-deciding the window lets a later article connect two earlier ones, and lets an article move when new
reporting shows where it belongs. Each group keeps the story id most of its articles already had
(`carry_story_ids`); other groups become new stories. Only articles whose story changed are written.
Articles older than the window keep their story.
"""

from __future__ import annotations

import datetime as dt
import logging
from collections import Counter
from functools import cache

import numpy as np

from zaviot_pipeline.config import Settings
from zaviot_pipeline.grouping import GroupArticle, PairModel, carry_story_ids, group, similarity_to_rest
from zaviot_pipeline.ingest.prepare import new_id
from zaviot_pipeline.repository import ClusterArticle, Membership, Repository, StoryWrite

log = logging.getLogger(__name__)

# An article embedded late (an outage, a backfill) whose time is already outside the window is still
# grouped if it was ingested this recently; older ones (the v1 backlog) are left alone.
UNASSIGNED_LOOKBACK = dt.timedelta(days=7)


@cache
def shipped_model() -> PairModel:
    return PairModel.load()


def _hours(t: dt.datetime) -> float:
    return t.timestamp() / 3600


def run_cluster(
    repo: Repository, settings: Settings, *, now: dt.datetime | None = None, model: PairModel | None = None
) -> dict[str, int]:
    now = now or dt.datetime.now(dt.UTC)
    window = dt.timedelta(hours=settings.window_hours)
    arts = repo.articles_to_group(now - window, now - UNASSIGNED_LOOKBACK, settings.cluster_cap_per_run)
    if not any(a.story_id is None for a in arts):
        return {"clustered": 0, "stories_new": 0, "stories_grown": 0, "moved": 0, "window": len(arts)}

    g = group(
        [GroupArticle(a.id, a.title, a.lead, _hours(a.at), a.source_id, a.vector) for a in arts],
        model or shipped_model(),
        window_hours=settings.window_hours,
        tau=settings.group_tau,
    )
    carried = carry_story_ids(g.labels, [a.story_id for a in arts])
    sids = [c or new_id() for c in carried]

    members_of: dict[int, list[ClusterArticle]] = {}
    for a, k in zip(arts, g.labels.tolist(), strict=True):
        members_of.setdefault(k, []).append(a)
    changed = sorted({k for a, k in zip(arts, g.labels.tolist(), strict=True) if a.story_id != sids[k]})
    stories = []
    for k in changed:
        ms = members_of[k]  # oldest first
        topics = Counter(m.topic for m in ms if m.topic is not None)
        stories.append(
            StoryWrite(
                id=sids[k],
                created=carried[k] is None,
                title=ms[0].title,  # used for new stories only; a summary replaces it
                topic=topics.most_common(1)[0][0] if topics else None,
                centroid=np.mean([m.vector for m in ms], axis=0, dtype=np.float64),
                last_activity_at=max(m.at for m in ms),
            )
        )
    sim = similarity_to_rest(g.labels, np.stack([a.vector for a in arts]))
    members = [
        Membership(a.id, sids[k], s)
        for a, k, s in zip(arts, g.labels.tolist(), sim, strict=True)
        if a.story_id != sids[k]
    ]
    with repo.transaction():
        repo.save_clusters(stories, members)

    known = set(carried) - {None}
    new_ids = {a.id for a in arts if a.story_id is None}
    counts = {
        "clustered": len(new_ids),  # articles placed for the first time
        "joined_existing": sum(1 for m in members if m.article_id in new_ids and m.story_id in known),
        "moved": sum(1 for m in members if m.article_id not in new_ids),
        "stories_new": sum(s.created for s in stories),
        "stories_grown": sum(not s.created for s in stories),
        "window": len(arts),
        "pairs": g.n_pairs,
    }
    log.info("cluster %s", counts)
    return counts
