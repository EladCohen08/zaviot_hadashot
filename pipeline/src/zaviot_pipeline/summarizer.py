"""Structured story summaries: a neutral title, 2-4 cited facts, and how each side of the map frames it.

The model only writes text and cites short refs (A1, A2...); which outlets count as left / centre / right
comes from `source.lean` in our database, never from the model. Output is validated and normalised to the
StorySummaryV1 JSON shape the web reads (packages/db/src/summary.ts)."""

from __future__ import annotations

import json
import logging
import time
from collections.abc import Callable, Sequence
from dataclasses import dataclass
from typing import Any, Literal, Protocol

from pydantic import BaseModel, Field, ValidationError

from zaviot_pipeline.text import clean_text, normalize_gershayim

log = logging.getLogger(__name__)

Side = Literal["LEFT", "CENTER", "RIGHT"]
LEAN_TO_SIDE: dict[str, Side] = {
    "LEFT": "LEFT",
    "CENTER_LEFT": "LEFT",
    "CENTER": "CENTER",
    "CENTER_RIGHT": "RIGHT",
    "RIGHT": "RIGHT",
}
SIDE_HE = {"LEFT": "שמאל", "CENTER": "מרכז", "RIGHT": "ימין"}
MAX_ARTICLES = 25
# The model's topic rides in the summary dict to the repository, which stores it as story.topic and drops it
# from the summary JSON (the web's StorySummaryV1 shape has no topic).
TOPIC_KEY = "_topic"
LEDE_CHARS = 280


class SummaryError(RuntimeError):
    """The model failed or returned something unusable. The story stays stale; the next run retries."""


class QuotaError(SummaryError):
    """Rate limit or quota: stop summarising for this run."""


@dataclass(frozen=True, slots=True)
class SummaryArticle:
    id: str
    source_id: str
    source_name: str
    lean: str | None
    title: str
    description: str | None


@dataclass(frozen=True, slots=True)
class StoryInput:
    story_id: str
    articles: list[SummaryArticle]


# ---------------------------------------------------------------- what the model returns (response_schema)
class _Bullet(BaseModel):
    text: str = Field(description="עובדה אחת, משפט קצר, ניטרלי")
    refs: list[str] = Field(description="מזהי הכתבות שמבססות את העובדה, למשל A1")


class _Angle(BaseModel):
    side: Literal["LEFT", "CENTER", "RIGHT"]
    angle: str = Field(description="במה המסגור של כלי התקשורת בצד הזה שונה, משפט אחד")


TopicName = Literal[
    "SECURITY", "POLITICS", "ECONOMY", "TECH", "SPORTS", "HEALTH", "SOCIETY", "WORLD", "CRIME_LAW", "GENERAL"
]


class ModelSummary(BaseModel):
    title: str = Field(description="כותרת ניטרלית ועניינית, עד 12 מילים")
    topic: TopicName | None = Field(default=None, description="הנושא העיקרי של הסיפור")
    bullets: list[_Bullet] = Field(description="2 עד 4 עובדות")
    framing: list[_Angle] = Field(description="רק לצדדים שמופיעים ברשימה ורק אם יש הבדל מסגור אמיתי")


PROMPT = """אתה עורך חדשות ניטרלי באתר שמשווה בין כלי תקשורת בישראל.
לפניך כתבות מכלי תקשורת שונים על אותו סיפור. כל שורה: [מזהה] (כלי תקשורת, צד) כותרת — פתיח.

{articles}

כתוב:
1. title: כותרת ניטרלית ועניינית לסיפור.
2. bullets: 2 עד 4 עובדות קצרות. לכל עובדה ציין ב-refs את מזהי הכתבות שמבססות אותה.
3. topic: הנושא העיקרי, אחד מ: SECURITY (ביטחון וצבא), POLITICS (פוליטיקה וממשל), ECONOMY (כלכלה),
   TECH (טכנולוגיה ומדע), SPORTS (ספורט), HEALTH (בריאות), SOCIETY (חברה, חינוך, דת, תרבות),
   WORLD (חדשות חוץ), CRIME_LAW (פלילים ומשפט), GENERAL (אחר).
4. framing: לכל צד ({sides}) שבו יש הבדל מסגור אמיתי לעומת האחרים, משפט אחד שמתאר את המסגור.
   אם אין הבדל, רשימה ריקה.

חוקים: רק עובדות שמופיעות בטקסט; אל תמציא מספרים, שמות או ציטוטים. ניסוח ניטרלי, בלי שמות תואר טעונים.
אל תזכיר שמות של כלי תקשורת בתוך העובדות. עברית תקינה וטבעית."""


def side_of(lean: str | None) -> Side | None:
    return LEAN_TO_SIDE.get(lean) if lean else None


def build_prompt(story: StoryInput) -> tuple[str, dict[str, SummaryArticle]]:
    refs: dict[str, SummaryArticle] = {}
    lines: list[str] = []
    for n, a in enumerate(story.articles[:MAX_ARTICLES], 1):
        ref = f"A{n}"
        refs[ref] = a
        side = side_of(a.lean)
        lede = clean_text(a.description)[:LEDE_CHARS] if a.description else ""
        head = normalize_gershayim(clean_text(a.title))
        tail = f" — {normalize_gershayim(lede)}" if lede else ""
        lines.append(f"[{ref}] ({a.source_name}, {SIDE_HE[side] if side else 'לא מדורג'}) {head}{tail}")
    sides = sorted({s for a in refs.values() if (s := side_of(a.lean))})
    side_list = ", ".join(sides) if sides else "אין צדדים מדורגים: החזר framing ריק"
    return PROMPT.format(articles="\n".join(lines), sides=side_list), refs


def to_summary_json(parsed: ModelSummary, refs: dict[str, SummaryArticle], model: str) -> dict[str, Any]:
    """Validate the model's answer against the story and convert refs to article / source ids."""
    title = normalize_gershayim(clean_text(parsed.title))
    if not title:
        raise SummaryError("empty title")
    bullets: list[dict[str, Any]] = []
    for b in parsed.bullets[:4]:
        text = normalize_gershayim(clean_text(b.text))
        ids = list(dict.fromkeys(refs[r.strip()].id for r in b.refs if r.strip() in refs))
        if text and ids:  # a fact must cite at least one real article
            bullets.append({"text": text, "article_ids": ids})
    if not bullets:
        raise SummaryError("no bullet cites a real article")
    by_side: dict[Side, list[str]] = {}
    for a in refs.values():
        if side := side_of(a.lean):
            by_side.setdefault(side, [])
            if a.source_id not in by_side[side]:
                by_side[side].append(a.source_id)
    framing: list[dict[str, Any]] = []
    for f in parsed.framing:
        angle = normalize_gershayim(clean_text(f.angle))
        if f.side in by_side and angle and all(x["side"] != f.side for x in framing):
            framing.append({"side": f.side, "source_ids": by_side[f.side], "angle": angle})
    return {
        "version": 1,
        "title": title,
        "bullets": bullets,
        "framing": framing,
        "model": model,
        TOPIC_KEY: parsed.topic,
    }


class Summarizer(Protocol):
    model: str

    def summarize(self, story: StoryInput) -> dict[str, Any]:
        """StorySummaryV1 JSON. Raises SummaryError (QuotaError on rate limits)."""
        ...


class GeminiSummarizer:
    def __init__(
        self, api_key: str, model: str = "gemini-3.5-flash-lite", *, timeout_s: float = 60.0
    ) -> None:
        from google import genai
        from google.genai import types

        self.model = model
        self._types = types
        self._client = genai.Client(
            api_key=api_key,
            http_options=types.HttpOptions(
                timeout=int(timeout_s * 1000),
                retry_options=types.HttpRetryOptions(attempts=3, http_status_codes=[500, 502, 503, 504]),
            ),
        )

    def summarize(self, story: StoryInput) -> dict[str, Any]:
        from google.genai import errors

        prompt, refs = build_prompt(story)
        try:
            resp = self._client.models.generate_content(
                model=self.model,
                contents=prompt,
                config=self._types.GenerateContentConfig(
                    response_mime_type="application/json",
                    response_schema=ModelSummary,
                    temperature=0.2,
                ),
            )
        except errors.APIError as e:
            if e.code == 429 or e.code == 403:
                raise QuotaError(f"{e.code}: {str(e)[:200]}") from e
            raise SummaryError(f"{e.code}: {str(e)[:200]}") from e
        except Exception as e:  # network, timeout
            raise SummaryError(f"{type(e).__name__}: {str(e)[:200]}") from e
        parsed = resp.parsed
        if not isinstance(parsed, ModelSummary):
            try:
                parsed = ModelSummary.model_validate(json.loads(resp.text or ""))
            except (ValueError, ValidationError) as e:
                raise SummaryError(f"invalid JSON from model: {str(e)[:200]}") from e
        return to_summary_json(parsed, refs, self.model)


def summaries_for(
    summarizer: Summarizer,
    stories: Sequence[StoryInput],
    *,
    budget_s: float | None = None,
    clock: Callable[[], float] = time.monotonic,
) -> tuple[dict[str, dict[str, Any]], dict[str, str]]:
    """Summarise until done, the quota runs out or the time budget is spent (checked before each call, so
    a slow API can't push the job past its timeout and lose the batch). ({story_id: summary}, {id: error})."""
    done: dict[str, dict[str, Any]] = {}
    failed: dict[str, str] = {}
    deadline = None if budget_s is None else clock() + budget_s
    for s in stories:
        if deadline is not None and clock() >= deadline:
            log.warning("summary time budget spent; the rest wait for the next run")
            break
        try:
            done[s.story_id] = summarizer.summarize(s)
        except QuotaError as e:
            failed[s.story_id] = str(e)
            log.warning("summaries stopped for this run: %s", e)
            break
        except SummaryError as e:
            failed[s.story_id] = str(e)
            log.warning("summary failed for %s: %s", s.story_id, e)
    return done, failed
