"""`zaviot-eval`: score story grouping on the committed hand-labelled fixture.

    uv run zaviot-eval                    # metrics from the committed vectors (no model download)
    uv run zaviot-eval --check            # also fail (exit 1) if any F1 or AUC is > 2 pts under baseline.json
    uv run zaviot-eval --write-baseline   # accept the current numbers as the new baseline
    uv run zaviot-eval --live             # embed the fixture with the real model instead (downloads bge-m3)
    uv run zaviot-eval --refresh-vectors  # --live, then overwrite the committed vectors

Clustering runs with the production settings (JOIN_THRESHOLD, WINDOW_HOURS), so changing them is guarded too.
"""

from __future__ import annotations

import argparse
import json
import os
import sys
from pathlib import Path
from typing import Any

import numpy as np

from zaviot_pipeline.clustering import cluster_labels
from zaviot_pipeline.config import Settings
from zaviot_pipeline.embedder import SentenceTransformerEmbedder
from zaviot_pipeline.evaluation.fixture import (
    BASELINE_PATH,
    VECTORS_PATH,
    Fixture,
    VectorStore,
    load_fixture,
)
from zaviot_pipeline.evaluation.metrics import cluster_scores, gold_labels, pair_scores

TOLERANCE = 0.02
GUARDED = ("pair_f1", "bcubed_f1")
SWEEP = np.round(np.arange(0.56, 0.7201, 0.01), 2)


def evaluate(fx: Fixture, store: VectorStore, threshold: float, window_hours: float) -> dict[str, Any]:
    windows: dict[str, dict[str, float | int]] = {}
    sweep: dict[str, list[float]] = {}
    for w in fx.windows:
        vecs = store.get(w.titles)
        gold = gold_labels(len(w.titles), w.groups)
        pred = cluster_labels(vecs, w.hours, threshold=threshold, window_hours=window_hours)
        windows[w.name] = cluster_scores(pred, gold).as_dict()
        sweep[w.name] = [
            cluster_scores(
                cluster_labels(vecs, w.hours, threshold=float(t), window_hours=window_hours), gold
            ).pair_f1
            for t in SWEEP
        ]
    mean = {k: float(np.mean([windows[w][k] for w in windows])) for k in GUARDED}

    # Honest estimate: the threshold is tuned on the other window(s) and scored on this one.
    tuned: dict[str, dict[str, float]] = {}
    for name in sweep:
        others = [o for o in sweep if o != name] or [name]
        best = int(np.argmax(np.mean([sweep[o] for o in others], axis=0)))
        tuned[name] = {"threshold": float(SWEEP[best]), "pair_f1": sweep[name][best]}

    a = store.get([p.a for p in fx.pairs])
    b = store.get([p.b for p in fx.pairs])
    ps = pair_scores((a * b).sum(axis=1), [p.label for p in fx.pairs])
    return {
        "threshold": threshold,
        "window_hours": window_hours,
        "windows": windows,
        "mean": mean,
        "pairs": {"auc": ps.auc, "average_precision": ps.average_precision, "n": ps.n_pairs},
        "cross_tuned": tuned,
        "sweep": {"thresholds": [float(t) for t in SWEEP], "pair_f1": sweep},
    }


def guarded_metrics(r: dict[str, Any]) -> dict[str, float]:
    out = {f"{w}.{k}": float(v[k]) for w, v in r["windows"].items() for k in GUARDED}
    out |= {f"mean.{k}": float(v) for k, v in r["mean"].items()}
    out["pairs.auc"] = float(r["pairs"]["auc"])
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
        f"### Story grouping eval (threshold {r['threshold']}, window {r['window_hours']:.0f} h)",
        "",
        "| window | pairwise P | pairwise R | **pairwise F1** | B-cubed F1 | ARI | articles | clusters |",
        "|---|---|---|---|---|---|---|---|",
    ]
    for name, s in r["windows"].items():
        lines.append(
            f"| {name} | {s['pair_precision']:.3f} | {s['pair_recall']:.3f} | "
            f"{cell(f'{name}.pair_f1', s['pair_f1'])} | {cell(f'{name}.bcubed_f1', s['bcubed_f1'])} | "
            f"{s['ari']:.3f} | {s['n_articles']} | {s['n_pred_clusters']} |"
        )
    m = r["mean"]
    mean_pf1 = cell("mean.pair_f1", m["pair_f1"])
    lines.append(f"| **mean** | | | {mean_pf1} | {cell('mean.bcubed_f1', m['bcubed_f1'])} | | | |")
    p = r["pairs"]
    lines += [
        "",
        f"Pair AUC on {p['n']} hand-labelled pairs: {cell('pairs.auc', p['auc'])} "
        f"(AP {p['average_precision']:.3f})",
        "Threshold tuned on the other window: "
        + ", ".join(f"{w} {v['pair_f1']:.3f} at {v['threshold']}" for w, v in r["cross_tuned"].items()),
        "",
        "Pairwise F1 by threshold: "
        + " ".join(
            f"{t:.2f}:{np.mean([r['sweep']['pair_f1'][w][i] for w in r['sweep']['pair_f1']]):.2f}"
            for i, t in enumerate(r["sweep"]["thresholds"])
        ),
    ]
    return "\n".join(lines)


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(
        prog="zaviot-eval", description="Score story grouping on the hand-labelled fixture."
    )
    ap.add_argument(
        "--check", action="store_true", help=f"exit 1 if a metric drops > {TOLERANCE} under baseline"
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

    result = evaluate(fx, store, settings.join_threshold, settings.window_hours)
    baseline = json.loads(BASELINE_PATH.read_text()) if BASELINE_PATH.exists() else None
    report = render(result, baseline)
    print(report)
    if summary := os.environ.get("GITHUB_STEP_SUMMARY"):
        with Path(summary).open("a", encoding="utf-8") as f:
            f.write(report + "\n")
    if a.json:
        a.json.write_text(json.dumps(result, indent=1))
    if a.write_baseline:
        keep = {k: result[k] for k in ("threshold", "window_hours", "windows", "mean", "pairs")}
        BASELINE_PATH.write_text(json.dumps(keep, indent=1) + "\n")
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
