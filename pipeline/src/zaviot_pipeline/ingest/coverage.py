"""`zaviot-coverage`: per-outlet yield and feed health, read from the database (read-only).

uv run zaviot-coverage              # last 24 h, every curated outlet, then every feed with a problem
uv run zaviot-coverage --hours 6 --json
"""

from __future__ import annotations

import argparse
import datetime as dt
import json
import sys
from collections import defaultdict
from dataclasses import asdict, dataclass, field
from typing import Any, cast

import psycopg

from zaviot_pipeline.config import Settings
from zaviot_pipeline.ingest.models import FALLBACK_PRIORITY, STALE_AFTER

DEAD_AFTER = dt.timedelta(hours=Settings().feed_dead_after_hours)


@dataclass
class FeedRow:
    url: str
    path: str  # RSS | SITEMAP | GOOGLE_SITE | GOOGLE_TOPIC
    priority: int
    enabled: bool
    disabled_reason: str | None
    last_ok_at: dt.datetime | None
    failures: int
    last_error: str | None
    last_item_count: int | None
    last_item_at: dt.datetime | None
    created_at: dt.datetime | None = None
    articles: int = 0  # stored in the window from this feed
    standby: bool = False  # a fallback the run skips because the outlet has a healthy feed

    def healthy(self, now: dt.datetime) -> bool:  # same rule as stages.ingest.is_healthy
        return (
            self.enabled
            and self.failures < 2
            and (self.last_item_at is None or self.last_item_at >= now - STALE_AFTER)
        )

    def state(self, now: dt.datetime) -> str:
        if not self.enabled:
            return "off"
        if self.standby:
            return "standby"
        since = self.last_ok_at or self.created_at
        if self.failures and (since is None or since < now - DEAD_AFTER):
            return "DEAD"
        if self.failures:
            return "failing"
        if self.last_item_at is not None and self.last_item_at < now - STALE_AFTER:
            return "stale"
        if self.last_ok_at is None:
            return "new"
        return "ok"


@dataclass
class OutletRow:
    slug: str
    name: str
    articles: int = 0
    by_path: dict[str, int] = field(default_factory=dict[str, int])
    feeds: list[FeedRow] = field(default_factory=list[FeedRow])

    def status(self, now: dt.datetime) -> str:
        states = [f.state(now) for f in self.feeds]
        if not self.feeds or all(s == "off" for s in states):
            return "no feed"
        if self.articles == 0:
            return "SILENT"
        if "DEAD" in states:
            return "degraded"
        return "ok"


def _path(ftype: str | None, source_id: object) -> str:
    if ftype is None:
        return "UNKNOWN"  # v1 rows, or the feed was deleted
    if ftype == "GOOGLE_NEWS":
        return "GOOGLE_SITE" if source_id is not None else "GOOGLE_TOPIC"
    return ftype


def collect(conn: psycopg.Connection[Any], hours: float) -> list[OutletRow]:
    since = dt.datetime.now(dt.UTC) - dt.timedelta(hours=hours)
    outlets: dict[str, OutletRow] = {}
    for sid, slug, name in conn.execute("SELECT id, slug, name FROM source WHERE curated ORDER BY slug"):
        outlets[str(sid)] = OutletRow(str(slug), str(name))
    feeds: dict[str, FeedRow] = {}
    for r in conn.execute(
        """SELECT id, source_id, url, type::text, priority, enabled, disabled_reason, last_ok_at,
                  consecutive_failures, last_error, last_item_count, last_item_at, created_at
           FROM source_feed WHERE source_id IS NOT NULL ORDER BY priority, url"""
    ):
        row = FeedRow(
            url=str(r[2]),
            path=_path(str(r[3]), r[1]),
            priority=int(r[4]),
            enabled=bool(r[5]),
            disabled_reason=cast(str | None, r[6]),
            last_ok_at=cast(dt.datetime | None, r[7]),
            failures=int(r[8]),
            last_error=cast(str | None, r[9]),
            last_item_count=cast(int | None, r[10]),
            last_item_at=cast(dt.datetime | None, r[11]),
            created_at=cast(dt.datetime | None, r[12]),
        )
        feeds[str(r[0])] = row
        if (o := outlets.get(str(r[1]))) is not None:
            o.feeds.append(row)
    now = dt.datetime.now(dt.UTC)
    for o in outlets.values():
        if any(f.healthy(now) for f in o.feeds if f.priority < FALLBACK_PRIORITY):
            for f in o.feeds:
                f.standby = f.enabled and f.priority >= FALLBACK_PRIORITY
    per_path: dict[str, dict[str, int]] = defaultdict(dict)
    for sid, ftype, fsrc, fid, n in conn.execute(
        """SELECT a.source_id, f.type::text, f.source_id, a.feed_id, count(*)
           FROM article a LEFT JOIN source_feed f ON f.id = a.feed_id
           WHERE a.ingested_at >= %s GROUP BY 1, 2, 3, 4""",
        [since],
    ):
        if (o := outlets.get(str(sid))) is None:
            continue
        path = _path(cast(str | None, ftype), fsrc)
        per_path[str(sid)][path] = per_path[str(sid)].get(path, 0) + int(n)
        o.articles += int(n)
        if fid is not None and (f := feeds.get(str(fid))) is not None:
            f.articles += int(n)
    for sid, paths in per_path.items():
        outlets[sid].by_path = paths
    return list(outlets.values())


def _age(t: dt.datetime | None, now: dt.datetime) -> str:
    if t is None:
        return "never"
    mins = int((now - t).total_seconds() // 60)
    return f"{mins}m ago" if mins < 120 else f"{mins // 60}h ago"


def render(rows: list[OutletRow], hours: float, now: dt.datetime) -> str:
    out = [f"Coverage, last {hours:g} h ({len(rows)} curated outlets)", ""]
    out.append(f"{'outlet':<14} {'status':<9} {'articles':>8}  by path                         feeds")
    for o in sorted(rows, key=lambda o: (-o.articles, o.slug)):
        paths = " ".join(f"{k.lower()}={v}" for k, v in sorted(o.by_path.items(), key=lambda kv: -kv[1]))
        states = defaultdict[str, int](int)
        for f in o.feeds:
            states[f.state(now)] += 1
        feeds = " ".join(f"{k}:{v}" for k, v in sorted(states.items()))
        out.append(f"{o.slug:<14} {o.status(now):<9} {o.articles:>8}  {paths:<31} {feeds}")
    total = sum(o.articles for o in rows)
    yielding = sum(o.articles > 0 for o in rows)
    out += ["", f"total {total} articles; {yielding}/{len(rows)} outlets yielded at least one", ""]
    problems = [
        (o.slug, f) for o in rows for f in o.feeds if f.state(now) in ("DEAD", "failing", "stale", "off")
    ]
    if problems:
        out.append("Feeds needing attention:")
        for slug, f in sorted(problems, key=lambda p: (p[1].state(now), p[0])):
            why = f.disabled_reason if f.state(now) == "off" else (f.last_error or "")
            if f.state(now) == "stale":
                why = f"newest item {_age(f.last_item_at, now)} old"
            seen = "" if f.state(now) == "off" else f"last ok {_age(f.last_ok_at, now):>6}  "
            out.append(f"  {f.state(now):<8} {slug:<14} {seen}{f.url}  {why}"[:240])
    return "\n".join(out)


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(prog="zaviot-coverage", description="Per-outlet yield and feed health.")
    ap.add_argument("--hours", type=float, default=24.0)
    ap.add_argument("--json", action="store_true")
    a = ap.parse_args(argv)
    with psycopg.connect(Settings().require_database_url(), autocommit=True, connect_timeout=15) as conn:
        rows = collect(conn, a.hours)
    now = dt.datetime.now(dt.UTC)
    if a.json:
        payload = [asdict(o) | {"status": o.status(now)} for o in rows]
        json.dump(payload, sys.stdout, ensure_ascii=False, indent=1, default=str)
        print()
    else:
        print(render(rows, a.hours, now))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
