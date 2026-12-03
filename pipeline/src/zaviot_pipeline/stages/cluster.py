"""Stage 3: attach every embedded, unassigned article to a story (one transaction).

Loads the stories active around the new articles, runs the same `OnlineClusterer` the eval scores, and
writes back new stories, grown centroids and memberships. Selection is by state (`story_id IS NULL`), so a
crashed run leaves the articles unassigned and the next run assigns them."""

from __future__ import annotations

import datetime as dt
import logging
from collections import Counter

import numpy as np

from zaviot_pipeline.clustering import OnlineClusterer
from zaviot_pipeline.config import Settings
from zaviot_pipeline.ingest.prepare import new_id
from zaviot_pipeline.repository import ClusterArticle, Membership, Repository, StoryWrite

log = logging.getLogger(__name__)

# Articles ingested longer ago than this are never clustered (the v1 backlog, or a pipeline outage this long).
CLUSTER_LOOKBACK = dt.timedelta(days=7)


def _hours(t: dt.datetime) -> float:
    return t.timestamp() / 3600


def _from_hours(h: float) -> dt.datetime:
    return dt.datetime.fromtimestamp(h * 3600, tz=dt.UTC)


def run_cluster(repo: Repository, settings: Settings, *, now: dt.datetime | None = None) -> dict[str, int]:
    now = now or dt.datetime.now(dt.UTC)
    articles = repo.articles_to_cluster(now - CLUSTER_LOOKBACK, settings.cluster_cap_per_run)
    if not articles:
        return {"clustered": 0, "stories_new": 0, "stories_grown": 0}
    window = dt.timedelta(hours=settings.window_hours)
    earliest = min(a.at for a in articles)
    seeds = repo.active_stories(earliest - window)

    dim = articles[0].vector.shape[0]
    c = OnlineClusterer(dim, threshold=settings.join_threshold, window_hours=settings.window_hours)
    c.load(seeds)
    n_seeded = c.n_clusters
    vecs = np.stack([a.vector for a in articles])
    hours = np.array([_hours(a.at) for a in articles])
    assignments = c.add_many(vecs, hours)

    first_member: dict[int, ClusterArticle] = {}
    members_by_cluster: dict[int, list[ClusterArticle]] = {}
    for a, asg in sorted(zip(articles, assignments, strict=True), key=lambda p: p[0].at):
        first_member.setdefault(asg.cluster, a)
        members_by_cluster.setdefault(asg.cluster, []).append(a)

    story_ids: dict[int, str] = {}
    stories: list[StoryWrite] = []
    for k, members in members_by_cluster.items():
        created = k >= n_seeded
        sid = new_id() if created else c.story_ids[k]
        assert sid is not None
        story_ids[k] = sid
        topics = Counter(m.topic for m in members if m.topic is not None)
        stories.append(
            StoryWrite(
                id=sid,
                created=created,
                title=first_member[k].title,
                topic=topics.most_common(1)[0][0] if topics else None,
                centroid=c.centroid(k),
                last_activity_at=_from_hours(c.last_hours(k)),
            )
        )
    members = [
        Membership(a.id, story_ids[asg.cluster], asg.similarity)
        for a, asg in zip(articles, assignments, strict=True)
    ]
    with repo.transaction():
        repo.save_clusters(stories, members)

    counts = {
        "clustered": len(articles),
        "stories_new": sum(s.created for s in stories),
        "stories_grown": sum(not s.created for s in stories),
        "stories_active": n_seeded,
        "joined_existing": sum(1 for asg in assignments if asg.cluster < n_seeded),
    }
    log.info("cluster %s", counts)
    return counts
