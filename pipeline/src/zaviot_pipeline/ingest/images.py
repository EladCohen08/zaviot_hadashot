"""Best-effort lead image for new articles whose feed gave none: the page's og:image / twitter:image.

Capped per run and only for articles stored in this run, so a page is fetched at most once."""

from __future__ import annotations

import asyncio
import re
from collections.abc import Sequence

import httpx

from zaviot_pipeline.ingest.fetch import USER_AGENT

_META = re.compile(r"<meta\b[^>]*>", re.I)
_IS_IMAGE = re.compile(r"""(?:property|name)\s*=\s*['"](?:og:image|twitter:image)(?::src)?['"]""", re.I)
_CONTENT = re.compile(r"""content\s*=\s*['"]([^'"]+)['"]""", re.I)
_HEAD_BYTES = 256 * 1024


def og_image(html: str) -> str | None:
    for tag in _META.findall(html):
        if _IS_IMAGE.search(tag) and (m := _CONTENT.search(tag)):
            url = m.group(1).replace("&amp;", "&").strip()
            if url.startswith("http"):
                return url
    return None


async def _one(client: httpx.AsyncClient, url: str) -> str | None:
    try:
        async with client.stream("GET", url) as r:
            if r.status_code != 200:
                return None
            buf = b""
            async for chunk in r.aiter_bytes():
                buf += chunk
                if len(buf) >= _HEAD_BYTES or b"</head>" in buf:
                    break
        return og_image(buf.decode(r.encoding or "utf-8", errors="replace"))
    except httpx.HTTPError:
        return None


async def find_images(
    targets: Sequence[tuple[str, str]], *, timeout_s: float = 6.0, concurrency: int = 8
) -> dict[str, str]:
    """(article_id, url) pairs -> {article_id: image_url} for the pages that have one."""
    sem = asyncio.Semaphore(concurrency)
    async with httpx.AsyncClient(
        timeout=httpx.Timeout(timeout_s), follow_redirects=True, headers={"User-Agent": USER_AGENT}
    ) as client:

        async def one(aid: str, url: str) -> tuple[str, str | None]:
            async with sem:
                try:
                    async with asyncio.timeout(timeout_s * 2):
                        return aid, await _one(client, url)
                except TimeoutError:
                    return aid, None

        pairs = await asyncio.gather(*(one(a, u) for a, u in targets))
    return {a: img for a, img in pairs if img}
