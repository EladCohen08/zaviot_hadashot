from __future__ import annotations

from typing import Any

import pytest
from google.genai import errors

from tests.fakes import FakeSummarizer
from zaviot_pipeline.summarizer import (
    TOPIC_KEY,
    GeminiSummarizer,
    ModelSummary,
    QuotaError,
    StoryInput,
    SummaryArticle,
    SummaryError,
    build_prompt,
    summaries_for,
    to_summary_json,
)

STORY = StoryInput(
    "st1",
    [
        SummaryArticle(
            "a1", "haaretz", "הארץ", "LEFT", 'הכנסת אישרה פטור ממע"מ', "ההצבעה הסתיימה ב-59 מול 25"
        ),
        SummaryArticle("a2", "c14", "ערוץ 14", "RIGHT", "ניצחון לקואליציה: פטור ממע״מ אושר", None),
        SummaryArticle("a3", "ynet", "ynet", "CENTER", "פטור ממע״מ על יבוא אישי אושר", None),
        SummaryArticle("a4", "sport5", "ספורט 5", None, "גם הספורט מגיב", None),
    ],
)


def model_answer(**kw: Any) -> ModelSummary:
    base: dict[str, Any] = {
        "title": 'פטור ממע"מ על יבוא אישי אושר',
        "bullets": [{"text": "הכנסת אישרה את החוק", "refs": ["A1", "A2", "A9"]}],
        "framing": [{"side": "RIGHT", "angle": 'מציג זאת כניצחון לקואליציה"'}],
        "topic": "POLITICS",
    }
    return ModelSummary.model_validate(base | kw)


def test_prompt_lists_refs_sides_and_normalised_gershayim() -> None:
    prompt, refs = build_prompt(STORY)
    assert list(refs) == ["A1", "A2", "A3", "A4"]
    assert "[A1] (הארץ, שמאל) הכנסת אישרה פטור ממע״מ — ההצבעה הסתיימה ב-59 מול 25" in prompt
    assert "(ספורט 5, לא מדורג)" in prompt
    assert "CENTER, LEFT, RIGHT" in prompt
    assert 'מע"מ' not in prompt


def test_summary_json_maps_refs_and_uses_our_leans() -> None:
    _, refs = build_prompt(STORY)
    out = to_summary_json(model_answer(), refs, "m")
    assert out["version"] == 1
    assert out["title"] == "פטור ממע״מ על יבוא אישי אושר"
    assert out["bullets"] == [{"text": "הכנסת אישרה את החוק", "article_ids": ["a1", "a2"]}]  # A9 dropped
    assert out["framing"] == [
        {"side": "RIGHT", "source_ids": ["c14"], "angle": 'מציג זאת כניצחון לקואליציה"'}
    ]
    assert out["model"] == "m"
    assert out[TOPIC_KEY] == "POLITICS"


def test_invented_sides_and_uncited_bullets_are_dropped() -> None:
    _, refs = build_prompt(StoryInput("s", STORY.articles[2:]))  # only CENTER + unrated
    out = to_summary_json(
        model_answer(
            bullets=[{"text": "x", "refs": []}, {"text": "y", "refs": ["A1"]}],
            framing=[
                {"side": "LEFT", "angle": "a"},
                {"side": "CENTER", "angle": "b"},
                {"side": "CENTER", "angle": "c"},
            ],
        ),
        refs,
        "m",
    )
    assert [b["text"] for b in out["bullets"]] == ["y"]
    assert out["framing"] == [{"side": "CENTER", "source_ids": ["ynet"], "angle": "b"}]
    with pytest.raises(SummaryError, match="no bullet"):
        to_summary_json(model_answer(bullets=[{"text": "x", "refs": ["A7"]}]), refs, "m")


def test_summaries_stop_at_quota_but_continue_past_bad_answers() -> None:
    class Flaky(FakeSummarizer):
        def summarize(self, story: StoryInput) -> dict[str, Any]:
            self.calls.append(story.story_id)
            if story.story_id == "bad":
                raise SummaryError("invalid JSON")
            if story.story_id == "quota":
                raise QuotaError("429")
            return super().summarize(story)

    s = Flaky()
    stories = [StoryInput(i, STORY.articles) for i in ("ok1", "bad", "ok2", "quota", "never")]
    done, failed = summaries_for(s, stories)
    assert sorted(done) == ["ok1", "ok2"]
    assert failed == {"bad": "invalid JSON", "quota": "429"}
    assert "never" not in s.calls


@pytest.mark.parametrize(("code", "exc"), [(429, QuotaError), (500, SummaryError), (400, SummaryError)])
def test_gemini_errors_are_mapped(monkeypatch: pytest.MonkeyPatch, code: int, exc: type[Exception]) -> None:
    g = GeminiSummarizer("test-key")

    def boom(**_: Any) -> Any:
        raise errors.APIError(code, {"error": {"message": "nope", "status": "X"}})

    monkeypatch.setattr(g._client.models, "generate_content", boom)
    with pytest.raises(exc):
        g.summarize(STORY)


def test_gemini_parses_schema_answer(monkeypatch: pytest.MonkeyPatch) -> None:
    g = GeminiSummarizer("test-key")

    class Resp:
        parsed = None
        text = model_answer().model_dump_json()

    monkeypatch.setattr(g._client.models, "generate_content", lambda **_: Resp())
    out = g.summarize(STORY)
    assert out["bullets"][0]["article_ids"] == ["a1", "a2"]

    Resp.text = "{not json"
    with pytest.raises(SummaryError, match="invalid JSON"):
        g.summarize(STORY)


def test_summaries_stop_when_the_time_budget_is_spent() -> None:
    ticks = iter([0.0, 0.0, 5.0, 11.0, 12.0])
    s = FakeSummarizer()
    stories = [StoryInput(i, STORY.articles) for i in ("a", "b", "c", "d")]
    done, failed = summaries_for(s, stories, budget_s=10.0, clock=lambda: next(ticks))
    assert sorted(done) == ["a", "b"]
    assert failed == {}
    assert s.calls == ["a", "b"]
