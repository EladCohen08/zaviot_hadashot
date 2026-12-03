"""Hebrew news text helpers: cleaning, the dedupe key, the junk filter and the text we embed."""

from __future__ import annotations

import html
import re
import unicodedata

_TAG = re.compile(r"<[^>]+>")
_CONTROL = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]")  # Postgres text rejects NUL
_ZERO_WIDTH = re.compile(r"[​-‏‪-‮⁦-⁩﻿]")
_WS = re.compile(r"\s+")
_HEB = "א-ת"
# A straight double quote between two Hebrew letters is a gershayim (מע"מ, צה"ל): it breaks JSON output
# from LLMs and reads differently from a quotation mark.
_GERSHAYIM = re.compile(rf"(?<=[{_HEB}])[\"“”](?=[{_HEB}])")
_GERESH = re.compile(rf"(?<=[{_HEB}])['’](?=[{_HEB}]|\s|$)")

# Mirror of the SQL function normalize_title() in packages/db (the DB computes article.title_norm with it).
_HEB_SEPARATORS = re.compile("[\u05be\u05c0\u05c3\u05c6]")  # maqaf, paseq, sof pasuq, nun hafukha
_NIQQUD = re.compile("[\u0591-\u05c7]")
_QUOTES = re.compile("[\u0022\u0027\u0060\u05f3\u05f4\u2018\u2019\u201c\u201d]")
_PUNCT_WS = re.compile(
    "[\u0009-\u000d\u0020-\u002f\u003a-\u0040\u005b-\u005e\u005f\u007b-\u007e\u00a0-\u00bf\u00d7"
    "\u00f7\u060c\u061b\u061f\u066a-\u066d\u2000-\u206f\u3000-\u303f\ufe30-\ufe4f\uff01-\uff0f]+"
)

JUNK = re.compile(
    r"הורוסקופ|מזל\s+(?:טלה|שור|תאומים|סרטן|אריה|בתולה|מאזניים|עקרב|קשת|גדי|דלי|דגים)"
    r"|הגרלת\s+הלוטו|טוטו.*תוצאות|מזג\s+האוויר\s+ל|Investing\.com|פרשת\s+השבוע"
)


def collapse_ws(s: str) -> str:
    return _WS.sub(" ", s).strip()


def clean_text(raw: str | None) -> str:
    """Feed text -> plain text: entities decoded, tags and invisible marks removed, NFC, one space."""
    if not raw:
        return ""
    s = html.unescape(html.unescape(raw))  # some feeds double-escape (&amp;quot;)
    s = _TAG.sub(" ", s)
    s = _CONTROL.sub("", _ZERO_WIDTH.sub("", s))
    s = unicodedata.normalize("NFC", s)
    return collapse_ws(s)


def normalize_gershayim(s: str) -> str:
    """`מע"מ` -> `מע״מ`, `ג'ורג'` -> `ג׳ורג׳` (Hebrew punctuation instead of ASCII quotes)."""
    return _GERESH.sub("׳", _GERSHAYIM.sub("״", s))


def title_key(title: str) -> str:
    """Same-outlet duplicate key; equals SQL `normalize_title(title)` (tested against Postgres)."""
    s = _HEB_SEPARATORS.sub(" ", title.lower())
    s = _NIQQUD.sub("", s)
    s = _QUOTES.sub("", s)
    return _PUNCT_WS.sub(" ", s).strip(" ")


def _trigrams(s: str) -> set[str]:
    out: set[str] = set()
    for w in title_key(s).split():
        w = f"  {w} "
        out.update(w[i : i + 3] for i in range(len(w) - 2))
    return out


def trigram_similarity(a: str, b: str) -> float:
    """About pg_trgm `similarity(normalize_title(a), normalize_title(b))`: shared / all word trigrams."""
    ta, tb = _trigrams(a), _trigrams(b)
    return len(ta & tb) / len(ta | tb) if ta and tb else 0.0


def is_junk(title: str) -> bool:
    """Horoscopes, lottery results, weather and weekly Torah portions are never news stories."""
    return bool(JUNK.search(title))


def embedding_text(title: str) -> str:
    """What we embed: the headline only, whitespace-collapsed.

    The 0.64 join threshold was tuned on headlines; adding the RSS lede is unmeasured (docs/clustering.md).
    """
    return collapse_ws(title)
