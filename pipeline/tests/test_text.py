from __future__ import annotations

import pytest

from zaviot_pipeline.text import clean_text, embedding_text, is_junk, normalize_gershayim, title_key


@pytest.mark.parametrize(
    ("raw", "want"),
    [
        ("  שלום&nbsp;עולם ", "שלום עולם"),
        ("<p>צה&quot;ל <b>תקף</b></p>", 'צה"ל תקף'),
        ("&amp;quot;כפול&amp;quot;", '"כפול"'),
        ("‏כותרת‎", "כותרת"),
        ("כות\x00רת\x07", "כותרת"),
        (None, ""),
    ],
)
def test_clean_text(raw: str | None, want: str) -> None:
    assert clean_text(raw) == want


def test_gershayim() -> None:
    assert normalize_gershayim('מע"מ ו-צה"ל') == "מע״מ ו-צה״ל"
    assert normalize_gershayim("ג'ורג' בוש") == "ג׳ורג׳ בוש"
    assert normalize_gershayim('הוא אמר "שלום"') == 'הוא אמר "שלום"'  # real quotes stay


def test_title_key_merges_cosmetic_variants() -> None:
    a = title_key('צה"ל תקף בלבנון!')
    b = title_key("צה״ל  תָּקַף בלבנון")
    assert a == b == "צהל תקף בלבנון"
    assert title_key("Ynet: 5 הרוגים") == "ynet 5 הרוגים"
    assert title_key("זינק ל־73%") == "זינק ל 73"


def test_junk() -> None:
    assert is_junk("הורוסקופ שבועי: מזל טלה")
    assert is_junk("תוצאות הגרלת הלוטו")
    assert not is_junk("הכנסת אישרה את התקציב")


def test_embedding_text_is_whitespace_only() -> None:
    assert embedding_text('  צה"ל \n תקף ') == 'צה"ל תקף'
