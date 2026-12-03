"""Canonical article URLs: one URL per article, whatever tracking junk the feed appended."""

from __future__ import annotations

from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit

# Query keys that never identify an article. Everything else is kept (some outlets use ?id=).
_TRACKING = {
    "fbclid",
    "gclid",
    "dclid",
    "msclkid",
    "igshid",
    "mc_cid",
    "mc_eid",
    "ref",
    "ref_src",
    "from",
    "rss",
    "source",
    "cmpid",
    "partner",
    "ito",
    "_ga",
}
_GOOGLE_KEEP = {"news.google.com"}  # opaque redirect ids: keep the URL untouched except `oc`


def canonical_url(raw: str) -> str | None:
    """`HTTP://WWW.ynet.co.il/a/?utm_source=rss#top` -> `https://www.ynet.co.il/a`. None if not http(s)."""
    raw = (raw or "").strip()
    if not raw or any(ord(ch) < 32 or ord(ch) == 127 for ch in raw):
        return None
    try:
        parts = urlsplit(raw)
        _ = parts.port  # raises on a bad port
    except ValueError:  # e.g. "http://[oops/x" (invalid IPv6 literal)
        return None
    scheme = parts.scheme.lower()
    if scheme not in ("http", "https") or not parts.netloc:
        return None
    host = parts.netloc.lower()
    if host.endswith(":80") or host.endswith(":443"):
        host = host.rsplit(":", 1)[0]
    if host in _GOOGLE_KEEP:
        query = urlencode([(k, v) for k, v in parse_qsl(parts.query, keep_blank_values=True) if k != "oc"])
        return urlunsplit(("https", host, parts.path, query, ""))
    query = urlencode(
        sorted(
            (k, v)
            for k, v in parse_qsl(parts.query, keep_blank_values=True)
            if not k.lower().startswith("utm_") and k.lower() not in _TRACKING
        )
    )
    path = parts.path.rstrip("/") or "/"
    if path == "/" and not query:
        path = ""
    return urlunsplit(("https", host, path, query, ""))


def domain_of(url: str | None) -> str | None:
    """Bare host without `www.`, the form `source.domain` uses."""
    if not url:
        return None
    try:
        host = urlsplit(url if "//" in url else f"//{url}").hostname
    except ValueError:
        return None
    if not host:
        return None
    host = host.lower()
    return host[4:] if host.startswith("www.") else host


def is_google_news(url: str) -> bool:
    return domain_of(url) == "news.google.com"
