"""An article's topic from its URL, where the URL says it (a section path, a sports or business site).

Feeds rarely carry a topic (only the Google News topic feeds do), so without this most stories had none and
the site's topic pages were nearly empty. General news sections (ynet /news, walla /news) say nothing: those
stories get their topic from the summary model instead (`summarizer.ModelSummary.topic`)."""

from __future__ import annotations

from urllib.parse import unquote, urlsplit

from zaviot_pipeline.ingest.models import Topic

# Whole outlets that cover one topic (host without "www.").
_HOSTS: dict[str, Topic] = {
    "globes.co.il": Topic.ECONOMY,
    "themarker.com": Topic.ECONOMY,
    "calcalist.co.il": Topic.ECONOMY,
    "bizportal.co.il": Topic.ECONOMY,
    "one.co.il": Topic.SPORTS,
    "sport5.co.il": Topic.SPORTS,
    "sport1.maariv.co.il": Topic.SPORTS,
    "geektime.co.il": Topic.TECH,
    "sports.walla.co.il": Topic.SPORTS,
    "finance.walla.co.il": Topic.ECONOMY,
    "tech.walla.co.il": Topic.TECH,
    "healthy.walla.co.il": Topic.HEALTH,
}

# (host, first path segment) -> topic. Hebrew segments as they read, URL-decoded.
_SECTIONS: dict[tuple[str, str], Topic] = {
    ("ynet.co.il", "sport"): Topic.SPORTS,
    ("ynet.co.il", "economy"): Topic.ECONOMY,
    ("ynet.co.il", "digital"): Topic.TECH,
    ("ynet.co.il", "health"): Topic.HEALTH,
    ("walla.co.il", "sports"): Topic.SPORTS,
    ("walla.co.il", "tech"): Topic.TECH,
    ("walla.co.il", "healthy"): Topic.HEALTH,
    ("walla.co.il", "finance"): Topic.ECONOMY,
    ("haaretz.co.il", "sport"): Topic.SPORTS,
    ("haaretz.co.il", "digital"): Topic.TECH,
    ("haaretz.co.il", "health"): Topic.HEALTH,
    ("mako.co.il", "news-military"): Topic.SECURITY,
    ("mako.co.il", "news-politics"): Topic.POLITICS,
    ("mako.co.il", "news-money"): Topic.ECONOMY,
    ("mako.co.il", "news-world"): Topic.WORLD,
    ("mako.co.il", "news-law"): Topic.CRIME_LAW,
    ("mako.co.il", "news-sport"): Topic.SPORTS,
    ("kikar.co.il", "world-news"): Topic.WORLD,
    ("kikar.co.il", "political-news"): Topic.POLITICS,
    ("kikar.co.il", "security-news"): Topic.SECURITY,
    ("kikar.co.il", "law-and-courts"): Topic.CRIME_LAW,
    ("kikar.co.il", "economy"): Topic.ECONOMY,
    ("kikar.co.il", "health"): Topic.HEALTH,
    ("maariv.co.il", "sport"): Topic.SPORTS,
    ("maariv.co.il", "business"): Topic.ECONOMY,
    ("kipa.co.il", "כלכלה"): Topic.ECONOMY,
    ("kipa.co.il", "ספורט"): Topic.SPORTS,
    ("srugim.co.il", "sport"): Topic.SPORTS,
    ("i24news.co.il", "sport"): Topic.SPORTS,
}


def topic_from_url(url: str) -> Topic | None:
    try:
        parts = urlsplit(url)
    except ValueError:
        return None
    host = (parts.hostname or "").removeprefix("www.")
    if host in _HOSTS:
        return _HOSTS[host]
    first = unquote(parts.path).strip("/").split("/", 1)[0].lower()
    return _SECTIONS.get((host, first))
