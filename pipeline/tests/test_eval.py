from __future__ import annotations

import json
from typing import Any

import numpy as np

from zaviot_pipeline.config import Settings
from zaviot_pipeline.evaluation.cli import compare, evaluate, main
from zaviot_pipeline.evaluation.fixture import BASELINE_PATH, VectorStore, load_fixture
from zaviot_pipeline.grouping import PairModel


def test_fixture_shape() -> None:
    fx = load_fixture()
    assert [(w.name, w.split) for w in fx.windows] == [
        ("G1", "dev"),
        ("G2", "dev"),
        ("G4", "dev"),
        ("G3", "test"),
        ("G5", "test"),
        ("G6", "test"),
    ]
    assert sum(len(w.articles) for w in fx.windows) == 3664
    for w in fx.windows:
        members = [i for g in w.groups for i in g]
        assert len(members) == len(set(members)), w.name  # an article is in at most one story
        assert all(len(g) >= 2 for g in w.groups)
        assert not set(members) & set(w.unscored), w.name  # unscored articles are in no story
        assert np.all(np.diff(w.hours) >= -72), w.name  # frozen order is roughly by time
    assert set(fx.agreement) == {w.name for w in fx.windows}


def test_committed_vectors_reproduce_baseline() -> None:
    base = json.loads(BASELINE_PATH.read_text())
    r = evaluate(load_fixture(), VectorStore.from_npz(), Settings(), PairModel.load())
    assert compare(r, base) == []
    assert abs(r["mean"]["all"]["pair_f1"] - base["mean"]["all"]["pair_f1"]) < 1e-9


def test_compare_flags_a_drop() -> None:
    base: dict[str, Any] = json.loads(BASELINE_PATH.read_text())
    worse = json.loads(json.dumps(base))
    worse["windows"]["G1"]["pair_f1"] -= 0.03
    assert compare(worse, base) == [
        f"G1.pair_f1: {worse['windows']['G1']['pair_f1']:.4f} < baseline "
        f"{base['windows']['G1']['pair_f1']:.4f} - 0.02"
    ]


def test_cli_check_fails_when_grouping_is_broken(monkeypatch: Any) -> None:
    monkeypatch.setenv("GROUP_TAU", "0.0")  # merges every candidate pair: chains everything together
    monkeypatch.delenv("GITHUB_STEP_SUMMARY", raising=False)
    assert main(["--check"]) == 1
    monkeypatch.delenv("GROUP_TAU")
    assert main(["--check"]) == 0


def test_compare_fails_on_nan() -> None:
    base: dict[str, Any] = json.loads(BASELINE_PATH.read_text())
    bad = json.loads(json.dumps(base))
    bad["mean"]["all"]["pair_f1"] = float("nan")
    assert len(compare(bad, base)) == 1
