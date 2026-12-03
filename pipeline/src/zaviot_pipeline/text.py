"""Hebrew news text helpers: cleaning, the dedupe key, the junk filter and the text we embed."""

from __future__ import annotations

import html
import re
import unicodedata

_TAG = re.compile(r"<[^>]+>")
_ZERO_WIDTH = re.compile(r"[​-‏‪-‮⁦-⁩﻿]")
_WS = re.compile(r"\s+")
_HEB = "א-ת"
# A straight double quote between two Hebrew letters is a gershayim (מע"מ, צה"ל): it breaks JSON output
# from LLMs and reads differently from a quotation mark.
_GERSHAYIM = re.compile(rf"(?<=[{_HEB}])[\"“”](?=[{_HEB}])")
_GERESH = re.compile(rf"(?<=[{_HEB}])['’](?=[{_HEB}]|\s|$)")

# Headline labels outlets prepend; dropped from the dedupe key only.
_LABEL_PREFIX = re.compile(r"^(?:(?:צפו|תיעוד|פרסום ראשון|הותר לפרסום|דיווח|בלעדי|עדכון|מבזק)\s*:\s*)+")
_PUNCT = re.compile(r"[\"'“”‘’„‟‚‛\-–—־,;:!?().\[\]{}<>/\\|״׳…]")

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
    s = _ZERO_WIDTH.sub("", s)
    s = unicodedata.normalize("NFC", s)
    return collapse_ws(s)


def normalize_gershayim(s: str) -> str:
    """`מע"מ` -> `מע״מ`, `ג'ורג'` -> `ג׳ורג׳` (Hebrew punctuation instead of ASCII quotes)."""
    return _GERESH.sub("׳", _GERSHAYIM.sub("״", s))


def title_key(title: str) -> str:
    """Aggressive key for same-outlet duplicate detection (ported from live-collect.ts normalizeTitle)."""
    s = clean_text(title).lower()
    s = _LABEL_PREFIX.sub("", s)
    s = _PUNCT.sub(" ", s)
    return collapse_ws(s)


def is_junk(title: str) -> bool:
    """Horoscopes, lottery results, weather and weekly Torah portions are never news stories."""
    return bool(JUNK.search(title))


def embedding_text(title: str) -> str:
    """What we embed: the headline only, whitespace-collapsed.

    The 0.64 join threshold was tuned on headlines; adding the RSS lede is unmeasured (docs/clustering.md).
    """
    return collapse_ws(title)
