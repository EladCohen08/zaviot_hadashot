"""`zaviot-eval`: score story grouping on the committed gold set (evaluation/data/README.md).

    uv run zaviot-eval                    # metrics from the committed vectors (no model download)
    uv run zaviot-eval --check            # also fail (exit 1) if a guarded F1 is > 2 pts under baseline.json
    uv run zaviot-eval --write-baseline   # accept the current numbers as the new baseline
    uv run zaviot-eval --live             # embed the fixture with the real model instead (downloads bge-m3)
    uv run zaviot-eval --refresh-vectors  # --live, then overwrite the committed vectors

Each window is grouped by the production code path with the production settings, so changing either is
guarded. Roundups and non-events (`unscored`) are grouped like any article and left out of the scores.
"""

from __future__ import annotations

import argparse
import json
import os
import sys
from pathlib import Path
from typing import Any

import numpy as np
import numpy.typing as npt

from zaviot_pipeline.config import Settings
from zaviot_pipeline.embedder import SentenceTransformerEmbedder
from zaviot_pipeline.evaluation.fixture import (
    BASELINE_PATH,
    VECTORS_PATH,
    Fixture,
    VectorStore,
    Window,
    load_fixture,
    window_articles,
)
from zaviot_pipeline.evaluation.metrics import cluster_scores, gold_labels
from zaviot_pipeline.grouping import PairModel
from zaviot_pipeline.grouping import group as group_articles

TOLERANCE = 0.02
GUARDED = ("pair_f1", "bcubed_f1")
REPORTED = ("pair_precision", "pair_recall", "pair_f1", "bcubed_f1", "ceaf_e", "pair_f1_wo_largest")


def group(w: Window, store: VectorStore, settings: Settings, model: PairModel) -> npt.NDArray[np.int64]:
    """The production grouping of one window: story label per article."""
    g = group_articles(
        window_articles(w, store), model, window_hours=settings.window_hours, tau=settings.group_tau
    )
    return g.labels


def evaluate(fx: Fixture, store: VectorStore, settings: Settings, model: PairModel) -> dict[str, Any]:
    windows: dict[str, dict[str, Any]] = {}
    for w in fx.windows:
        pred = group(w, store, settings, model)
        gold = gold_labels(len(w.articles), w.groups)
        m = w.scored
        windows[w.name] = {"split": w.split, **cluster_scores(pred[m], gold[m]).as_dict()}
    mean: dict[str, dict[str, float]] = {}
    for split in ("all", "dev", "test"):
        names = [n for n, s in windows.items() if split in ("all", s["split"])]
        mean[split] = {k: float(np.mean([windows[n][k] for n in names])) for k in REPORTED}
    return {
        "settings": {
            "method": "pair model + average linkage",
            "tau": model.tau if settings.group_tau is None else settings.group_tau,
            "neighbours": model.k,
            "window_hours": settings.window_hours,
        },
        "windows": windows,
        "mean": mean,
    }


def guarded_metrics(r: dict[str, Any]) -> dict[str, float]:
    out = {f"{w}.{k}": float(v[k]) for w, v in r["windows"].items() for k in GUARDED}
    out |= {f"mean.{k}": float(r["mean"]["all"][k]) for k in GUARDED}
    return out


def compare(current: dict[str, Any], baseline: dict[str, Any]) -> list[str]:
    cur, base = guarded_metrics(current), guarded_metrics(baseline)
    return [
        f"{k}: {cur.get(k, 0.0):.4f} < baseline {v:.4f} - {TOLERANCE}"
        for k, v in base.items()
        if not cur.get(k, 0.0) >= v - TOLERANCE  # NaN fails too
    ]


def render(r: dict[str, Any], baseline: dict[str, Any] | None) -> str:
    base = guarded_metrics(baseline) if baseline else {}

    def cell(key: str, val: float) -> str:
        if key not in base:
            return f"{val:.3f}"
        d = val - base[key]
        return f"{val:.3f} ({'+' if d >= 0 else ''}{d:.3f})"

    lines = [
        f"### Story grouping eval ({json.dumps(r['settings'])})",
        "",
        "| window | split | pairwise P | pairwise R | **pairwise F1** | B-cubed F1 | CEAF-e "
        "| pair F1 w/o largest | articles | stories |",
        "|---|---|---|---|---|---|---|---|---|---|",
    ]
    for name, s in r["windows"].items():
        lines.append(
            f"| {name} | {s['split']} | {s['pair_precision']:.3f} | {s['pair_recall']:.3f} | "
            f"{cell(f'{name}.pair_f1', s['pair_f1'])} | {cell(f'{name}.bcubed_f1', s['bcubed_f1'])} | "
            f"{s['ceaf_e']:.3f} | {s['pair_f1_wo_largest']:.3f} | {s['n_articles']} | "
            f"{s['n_pred_clusters']} |"
        )
    for split, m in r["mean"].items():
        pf1 = cell("mean.pair_f1", m["pair_f1"]) if split == "all" else f"{m['pair_f1']:.3f}"
        bf1 = cell("mean.bcubed_f1", m["bcubed_f1"]) if split == "all" else f"{m['bcubed_f1']:.3f}"
        lines.append(
            f"| **mean {split}** | | {m['pair_precision']:.3f} | {m['pair_recall']:.3f} | {pf1} | {bf1} | "
            f"{m['ceaf_e']:.3f} | {m['pair_f1_wo_largest']:.3f} | | |"
        )
    return "\n".join(lines)


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(prog="zaviot-eval", description="Score story grouping on the gold set.")
    ap.add_argument(
        "--check", action="store_true", help=f"exit 1 if a guarded F1 drops > {TOLERANCE} under baseline"
    )
    ap.add_argument("--write-baseline", action="store_true")
    ap.add_argument(
        "--live", action="store_true", help="embed with the real model instead of committed vectors"
    )
    ap.add_argument(
        "--refresh-vectors", action="store_true", help="--live and overwrite the committed vectors"
    )
    ap.add_argument("--json", type=Path, help="also write the full result as JSON here")
    a = ap.parse_args(argv)

    settings = Settings()
    fx = load_fixture()
    if a.live or a.refresh_vectors:
        embedder = SentenceTransformerEmbedder(
            settings.embed_model,
            batch_size=settings.embed_batch_size,
            max_seq_length=settings.embed_max_seq_length,
            cache_dir=settings.model_cache_dir,
            threads=settings.embed_threads,
        )
        store = VectorStore.from_embedder(embedder, fx.all_texts())
        if a.refresh_vectors:
            store.save_npz(VECTORS_PATH)
            store = VectorStore.from_npz(VECTORS_PATH)  # score what was committed (float16)
    else:
        store = VectorStore.from_npz(VECTORS_PATH)

    result = evaluate(fx, store, settings, PairModel.load())
    baseline = json.loads(BASELINE_PATH.read_text()) if BASELINE_PATH.exists() else None
    report = render(result, baseline)
    print(report)
    if summary := os.environ.get("GITHUB_STEP_SUMMARY"):
        with Path(summary).open("a", encoding="utf-8") as f:
            f.write(report + "\n")
    if a.json:
        a.json.write_text(json.dumps(result, indent=1))
    if a.write_baseline:
        BASELINE_PATH.write_text(json.dumps(result, indent=1) + "\n")
        print(f"\nbaseline written: {BASELINE_PATH}")
    if a.check:
        if baseline is None:
            print("\nno baseline.json: run --write-baseline", file=sys.stderr)
            return 1
        drops = compare(result, baseline)
        if drops:
            print("\nFAIL: quality dropped more than 2 pts:\n  " + "\n  ".join(drops), file=sys.stderr)
            return 1
        print("\nOK: within 2 pts of baseline")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
