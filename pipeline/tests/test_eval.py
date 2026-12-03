from __future__ import annotations

import json
from typing import Any

from zaviot_pipeline.evaluation.cli import compare, evaluate, main
from zaviot_pipeline.evaluation.fixture import BASELINE_PATH, VectorStore, load_fixture


def test_fixture_shape() -> None:
    fx = load_fixture()
    assert [w.name for w in fx.windows] == ["W1", "W2"]
    assert sum(len(w.titles) for w in fx.windows) == 1024
    assert len(fx.pairs) == 251


def test_committed_vectors_reproduce_baseline() -> None:
    base = json.loads(BASELINE_PATH.read_text())
    r = evaluate(load_fixture(), VectorStore.from_npz(), base["threshold"], base["window_hours"])
    assert compare(r, base) == []
    assert abs(r["mean"]["pair_f1"] - base["mean"]["pair_f1"]) < 1e-9


def test_compare_flags_a_drop() -> None:
    base: dict[str, Any] = json.loads(BASELINE_PATH.read_text())
    worse = json.loads(json.dumps(base))
    worse["windows"]["W1"]["pair_f1"] -= 0.03
    assert compare(worse, base) == [
        f"W1.pair_f1: {worse['windows']['W1']['pair_f1']:.4f} < baseline "
        f"{base['windows']['W1']['pair_f1']:.4f} - 0.02"
    ]


def test_cli_check_fails_when_threshold_is_broken(monkeypatch: Any) -> None:
    monkeypatch.setenv("JOIN_THRESHOLD", "0.5")  # chains everything together
    monkeypatch.delenv("GITHUB_STEP_SUMMARY", raising=False)
    assert main(["--check"]) == 1
    monkeypatch.delenv("JOIN_THRESHOLD")
    assert main(["--check"]) == 0


def test_compare_fails_on_nan() -> None:
    base: dict[str, Any] = json.loads(BASELINE_PATH.read_text())
    bad = json.loads(json.dumps(base))
    bad["mean"]["pair_f1"] = float("nan")
    assert len(compare(bad, base)) == 1
