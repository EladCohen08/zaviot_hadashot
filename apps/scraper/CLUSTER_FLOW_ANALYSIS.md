# Graph clustering flow analysis — where data is lost

## Full flow

1. **Fetch**  
   `prisma.article.findMany({ where: { story_id: null, published_at: { gte: since24h } } })`  
   → **635 articles** (unclustered, last 24h).

2. **Near-duplicate filter** (within each source)  
   For each source, pairwise cosine similarity on **embeddings**; if `sim > NEAR_DUP_THRESHOLD` (0.97), drop the older article.  
   → **509 dropped** → **126 articles** remain (or 48 if many lack embeddings; see below).

3. **Embeddings**  
   Articles missing `embedding` get one via `/embed` (title only). Any article that still has no embedding is **skipped when building nodes** (`if (!emb) continue`), so they never enter the graph.

4. **Build nodes**  
   One node per article (with embedding) and one per story.  
   → **48 nodes** if 78 articles had no embedding after step 3; otherwise 126 + story count.

5. **Candidate pairs (Top-K funnel)**  
   For each node, keep up to **TOP_K = 5** neighbors with `bgeSim >= 0.70` and `hoursApart <= 48`.  
   → **225 candidates**.

6. **Cross-encoder**  
   Pairs not in edge cache are sent to `/score` (two-stage: bgeSim < 0.5 → 0; else DictaBERT).  
   → **rawScores** per candidate.

7. **Heuristics + veto**  
   For each candidate: `finalScore = applyHeuristics(score, …)`. If `finalScore <= 0` or `finalScore < EDGE_THRESHOLD` (0.75), the pair is **vetoed** (no edge).  
   → **215 vetoed**, **10 edges** (≈ 8 articles linked into 2 stories given the small graph).

8. **Louvain**  
   Community detection on the graph built from the surviving edges.

---

## Bug 1: Near-duplicate filter (509/635 dropped)

**Code** (`graph-cluster.ts` lines 140–171):

```ts
const NEAR_DUP_THRESHOLD = 0.97;
const bySource = new Map<string, typeof rawArticles>();
// ... group by source_id ...
for (const [, group] of bySource) {
  for (let i = 0; i < group.length; i++) {
    // ...
    for (let j = i + 1; j < group.length; j++) {
      const sim = cosineSimilarityTyped(vecI, vecJ);
      if (sim > NEAR_DUP_THRESHOLD) {
        const keep = (newer article), drop = (older);
        toDrop.add(drop);
      }
    }
  }
}
```

- **Scope:** Within source only (correct).
- **Why it’s too aggressive:**  
  **0.97** is very strict in *distance* (only ~3% angle), but with **title-only** embeddings many articles from the same outlet (same topic, similar wording) sit above 0.97. So we treat “same topic / similar headline” as “duplicate” and drop most, leaving too few articles for clustering.
- **Fix:** Raise threshold to **0.99** (or 0.995) so only near-identical titles are dropped.

---

## Bug 2: Heuristics veto (215/225)

**Code** (`heuristics.ts`):

```ts
const BASE_THRESHOLD = 0.75;  // t=0h
const MAX_THRESHOLD = 0.88;   // t=36h
const MAX_HOURS = 36;

const required = BASE_THRESHOLD + (hoursApart / MAX_HOURS) * (MAX_THRESHOLD - BASE_THRESHOLD);
return score >= required ? score : 0;
```

**Veto in graph-cluster** (line 381):

```ts
if (finalScore <= 0 || finalScore < CLUSTERING_CONFIG.EDGE_THRESHOLD) {
  vetoedByHeuristics++;
  continue;
}
```

- **Time gate:**  
  `required` grows from 0.75 (0h) to 0.88 (36h). For articles **24h apart**, `required ≈ 0.84`. So we need **score ≥ 0.84** for such pairs.
- **Effect:**  
  Cross-encoder often returns scores in the **0.70–0.82** range for same-story pairs. Those are **below** the time-scaled bar (e.g. 0.84 at 24h), so `applyHeuristics` returns **0** and the pair is vetoed. So vetoes are mostly **“score below time-scaled threshold”**, not “too far in time” (we only have 24h of data).
- **Fix:** Lower the curve (e.g. **BASE 0.70**, **MAX 0.85**, **MAX_HOURS 48**) so that at 24h we need ~0.775 and more pairs pass.

---

## Bug 3: ARTICLE_LOOKBACK_HOURS and query

- **ARTICLE_LOOKBACK_HOURS = 24** is correct for “only today”.
- **Query** `story_id: null, published_at: { gte: since24h }` correctly fetches unclustered articles from the last 24 hours. No bug here.

---

## Summary: where data is lost

| Step              | In    | Out   | Cause |
|------------------|-------|-------|--------|
| Near-dup         | 635   | 126*  | 0.97 too low → too many “duplicates” within source. |
| Build nodes      | 126   | 48**  | Many articles without embedding skipped. |
| Candidates       | 48    | 225   | Top-5 neighbors per node. |
| Heuristics veto  | 225   | 10    | Time-scaled required threshold too high (0.75→0.88). |

\* 635 − 509 = 126.  
\** If only 48 nodes, then 78 articles had no embedding or were dropped earlier; the “48” is consistent with a very aggressive near-dup plus possible missing embeddings.

---

## Recommended code changes

1. **graph-cluster.ts:** `NEAR_DUP_THRESHOLD = 0.99` (or make it configurable).
2. **heuristics.ts:** Lower bar: e.g. `BASE_THRESHOLD = 0.70`, `MAX_THRESHOLD = 0.85`, `MAX_HOURS = 48`.
