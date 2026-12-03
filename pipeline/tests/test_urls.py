from __future__ import annotations

import pytest

from zaviot_pipeline.ingest.urls import canonical_url, domain_of


@pytest.mark.parametrize(
    ("raw", "want"),
    [
        (
            "HTTP://WWW.ynet.co.il/news/article/abc/?utm_source=rss#top",
            "https://www.ynet.co.il/news/article/abc",
        ),
        (
            "https://www.maariv.co.il/news/article-1?id=7&fbclid=x",
            "https://www.maariv.co.il/news/article-1?id=7",
        ),
        ("https://x.co.il/a?b=2&a=1", "https://x.co.il/a?a=1&b=2"),
        ("https://x.co.il:443/", "https://x.co.il"),
        ("https://news.google.com/rss/articles/CBMi_x?oc=5", "https://news.google.com/rss/articles/CBMi_x"),
        ("mailto:a@b.c", None),
        ("", None),
        ("/relative/path", None),
    ],
)
def test_canonical_url(raw: str, want: str | None) -> None:
    assert canonical_url(raw) == want


def test_domain_of() -> None:
    assert domain_of("https://www.ynet.co.il/x") == "ynet.co.il"
    assert domain_of("https://news.walla.co.il") == "news.walla.co.il"
    assert domain_of(None) is None


def test_malformed_urls_are_rejected_not_raised() -> None:
    assert canonical_url("http://[oops/x") is None
    assert canonical_url("https://x.co.il:99999/a") is None
    assert canonical_url("https://x.co.il/a\x00b") is None
    assert domain_of("http://[oops/x") is None
