"""
Overnight Gemini 2.5 Pro labeler for hard pairs.
Reads gemini_mining_queue.json, labels in batches of 5,
saves checkpoint after EVERY batch, resumes on restart.

Place in: apps/ai/labelers/gemini_massive_labeler.py
Run:      python3 gemini_massive_labeler.py
      OR: nohup python3 gemini_massive_labeler.py > labeler_log.txt 2>&1 &
Monitor:  tail -f labeler_log.txt
Output:   labeled_checkpoint.json
"""

import os, time, json, asyncio
from collections import deque, defaultdict
from dotenv import load_dotenv
from google import genai
from google.genai import types

script_dir = os.path.dirname(os.path.abspath(__file__))
load_dotenv(dotenv_path=os.path.normpath(os.path.join(script_dir, '../../../.env')))
client = genai.Client(api_key=os.getenv("GEMINI_API_KEY"))

MAX_REQUESTS = 900   # Pro is 1000/day, keep 100 buffer
BATCH_SIZE   = 5     # proven accurate in eval tests — do not change

# ── EXACT prompt from gemini_eval_test.py — proven 90.8% agreement ──────────
# DO NOT MODIFY without re-running gemini_eval_test.py first
SYSTEM = """אתה האלגוריתם הראשי של "Ground News". 
המשימה שלך: לקבוע אם שתי כותרות שייכות לאותו "Story Cluster". 
תחשוב: האם קורא שרוצה להבין אירוע חדשותי מסוים צריך לראות את שתי הכתבות האלו יחד?

התאמה (1) — כן:
1. אותו אירוע נקודתי ממקורות שונים.
2. דיווח עובדתי + ביקורת/דעה ישירה עליו (שיר + ביקורת עליו).
3. פעולה + תגובה מיידית (פסק דין + תגובת הקורבן, נאום פוליטי + ציוץ תגובה).
4. עדכון מתגלגל (פיצוץ -> 3 פצועים -> 10 פצועים).

לא התאמה (0) — לא:
1. אותו נושא, מיקום שונה: פשיטה בת"א vs פשיטה בחיפה -> 0.
2. מבצעים דומים מחברות שונות: משחק חינם ב-Steam vs משחק חינם ב-Epic -> 0.
3. דוחות כספיים משנים שונות: רווח 2025 vs יעדים ל-2027 -> 0.
4. אירועים נפרדים באותו יום: שתי תאונות דרכים שונות או שני אירועי ירי נפרדים בלבנון.

החזר אך ורק מערך JSON: [1, 0, 1, ...]"""

def build_prompt(batch):
    """Exact same format as working eval script."""
    lines = ["תייג את הזוגות הבאים:\n"]
    for i, p in enumerate(batch):
        lines.append(f"זוג {i+1}:\nA: {p['title_a']}\nB: {p['title_b']}")
    return "\n\n".join(lines)

# ── RATE LIMITER — exact copy from working eval script ───────
class RateLimiter:
    def __init__(self, rpm):
        self.rpm            = rpm
        self.calls          = deque()
        self.last_call_time = 0
        self.lock           = asyncio.Lock()

    async def wait(self):
        async with self.lock:
            now = time.time()
            time_since_last = now - self.last_call_time
            if time_since_last < 2.5:
                await asyncio.sleep(2.5 - time_since_last)
            now = time.time()
            while self.calls and now - self.calls[0] > 60:
                self.calls.popleft()
            if len(self.calls) >= self.rpm:
                sleep_time = 60.0 - (now - self.calls[0])
                if sleep_time > 0:
                    await asyncio.sleep(sleep_time)
            self.calls.append(time.time())
            self.last_call_time = time.time()

# ── API CALL ─────────────────────────────────────────────────
async def call_gemini(batch, batch_idx, rate_limiter):
    await rate_limiter.wait()
    prompt = build_prompt(batch)

    for attempt in range(1, 4):
        start = time.time()
        try:
            resp = await asyncio.to_thread(
                client.models.generate_content,
                model="gemini-2.5-pro",
                contents=prompt,
                config=types.GenerateContentConfig(
                    system_instruction=SYSTEM,
                    response_mime_type='application/json',
                )
            )
            elapsed = time.time() - start
            text    = resp.text.strip().replace("```json","").replace("```","").strip()
            result  = json.loads(text)

            if not isinstance(result, list):
                raise ValueError(f"Not a list: {text[:80]}")

            return result[:len(batch)], elapsed  # forgiving — trim if model returns N+1

        except Exception as e:
            elapsed = time.time() - start
            err     = str(e)
            if any(code in err for code in ["429", "503", "500"]):
                wait = 15 * attempt
                print(f"\n  ⚠️  Batch {batch_idx} busy (attempt {attempt}/3), retrying in {wait}s...", flush=True)
                await asyncio.sleep(wait)
            else:
                print(f"\n  ❌ Batch {batch_idx} fatal: {err[:80]}", flush=True)
                return None, elapsed

    return None, 0

# ── MAIN ─────────────────────────────────────────────────────
async def main():
    queue_path      = os.path.join(script_dir, "gemini_mining_queue.json")
    checkpoint_path = os.path.join(script_dir, "labeled_checkpoint.json")

    if not os.path.exists(queue_path):
        print(f"❌ Queue not found: {queue_path}")
        print(f"   Run: python3 mine_hard_queue.py first")
        return

    with open(queue_path, 'r', encoding='utf-8') as f:
        queue = json.load(f)

    # Load checkpoint — full resume support
    results   = {}
    file_lock = asyncio.Lock()
    if os.path.exists(checkpoint_path):
        try:
            with open(checkpoint_path, 'r', encoding='utf-8') as f:
                results = json.load(f)
            print(f"🔄 Resuming — {len(results):,} pairs already labeled", flush=True)
        except Exception:
            print("⚠️  Checkpoint corrupted — fresh start", flush=True)
            results = {}

    already_done = len(results)
    remaining    = [p for p in queue if f"{p['id_a']}_{p['id_b']}" not in results]

    batches      = [remaining[i:i+BATCH_SIZE] for i in range(0, len(remaining), BATCH_SIZE)]
    batches      = batches[:MAX_REQUESTS]  # never exceed daily API limit
    pairs_tonight = len(batches) * BATCH_SIZE
    est_min      = len(batches) * 3 // 60
    est_sec      = (len(batches) * 3) % 60

    print(f"\n🌙 OVERNIGHT GEMINI LABELER", flush=True)
    print(f"   Queue total:     {len(queue):,}", flush=True)
    print(f"   Already done:    {already_done:,}", flush=True)
    print(f"   Remaining:       {len(remaining):,}", flush=True)
    print(f"   Batches tonight: {len(batches):,} × {BATCH_SIZE} = ~{pairs_tonight:,} pairs", flush=True)
    print(f"   Max API calls:   {MAX_REQUESTS}", flush=True)
    print(f"   Est. time:       ~{est_min}h {est_sec}min", flush=True)
    if len(remaining) > pairs_tonight:
        nights_left = (len(remaining) - pairs_tonight) // (MAX_REQUESTS * BATCH_SIZE) + 1
        print(f"   Nights to finish queue: ~{nights_left + 1} more nights", flush=True)
    print(flush=True)

    rate_limiter  = RateLimiter(rpm=90)
    semaphore     = asyncio.Semaphore(5)
    request_count = 0
    count_lock    = asyncio.Lock()

    async def worker(batch, b_idx):
        nonlocal request_count

        async with count_lock:
            if request_count >= MAX_REQUESTS:
                return
            request_count += 1
            current = request_count

        async with semaphore:
            print(f"  ▶ Batch {b_idx+1}/{len(batches)} (req {current}/{MAX_REQUESTS})...",
                  end="", flush=True)
            preds, elapsed = await call_gemini(batch, b_idx+1, rate_limiter)

            if preds:
                async with file_lock:
                    for p, pred in zip(batch, preds):
                        key = f"{p['id_a']}_{p['id_b']}"
                        results[key] = {**p, "gemini_label": int(pred)}
                    # Save after EVERY batch — crash safe
                    with open(checkpoint_path, 'w', encoding='utf-8') as f:
                        json.dump(results, f, ensure_ascii=False)
                print(f" ✅ {elapsed:.1f}s", flush=True)
            else:
                print(f" ❌ FAILED (skipped, will retry on next run)", flush=True)

    tasks = [worker(b, i) for i, b in enumerate(batches)]
    await asyncio.gather(*tasks)

    # ── FINAL STATS — Gemini's ACTUAL labels, not heuristic ──
    total_new  = len(results) - already_done
    tonight    = {k: v for k, v in results.items()
                  if v.get("gemini_label") is not None}

    # Per-category: Gemini label=1 vs label=0
    by_cat = defaultdict(lambda: {"gemini_1": 0, "gemini_0": 0, "total": 0})
    for item in tonight.values():
        cat = item.get("category", "?")
        lbl = item.get("gemini_label", -1)
        by_cat[cat]["total"] += 1
        if lbl == 1:
            by_cat[cat]["gemini_1"] += 1
        else:
            by_cat[cat]["gemini_0"] += 1

    # Heuristic agreement: did Gemini agree with pos/neg heuristic?
    heuristic_agree = 0
    heuristic_total = 0
    for item in tonight.values():
        h   = item.get("heuristic", "")
        lbl = item.get("gemini_label", -1)
        if h and lbl != -1:
            heuristic_total += 1
            # pos heuristic → expect label=1, neg heuristic → expect label=0
            expected = 1 if h == "pos" else 0
            if lbl == expected:
                heuristic_agree += 1

    agree_rate = heuristic_agree / max(heuristic_total, 1)

    # Sim bucket breakdown of Gemini labels
    SIM_BUCKETS = [(0.50, 0.60), (0.60, 0.70), (0.70, 0.80), (0.80, 0.87)]
    bucket_stats = {b: {"gemini_1": 0, "gemini_0": 0} for b in SIM_BUCKETS}
    for item in tonight.values():
        sim = item.get("bge_sim", 0)
        lbl = item.get("gemini_label", -1)
        for b in SIM_BUCKETS:
            if b[0] <= sim < b[1]:
                if lbl == 1:
                    bucket_stats[b]["gemini_1"] += 1
                else:
                    bucket_stats[b]["gemini_0"] += 1
                break

    print(f"\n{'='*60}", flush=True)
    print(f"  🏁 DONE — {total_new:,} new pairs labeled tonight", flush=True)
    print(f"  Total in checkpoint: {len(results):,}", flush=True)
    print(f"{'='*60}", flush=True)

    print(f"\n  GEMINI LABEL DISTRIBUTION (actual, not heuristic):", flush=True)
    print(f"  {'Category':<25} {'match=1':>8} {'nomatch=0':>10} {'total':>7}", flush=True)
    print(f"  {'─'*55}", flush=True)
    for cat, counts in sorted(by_cat.items()):
        pct = 100 * counts['gemini_1'] / max(counts['total'], 1)
        print(f"  {cat:<25} {counts['gemini_1']:>8,} {counts['gemini_0']:>10,} "
              f"{counts['total']:>7,}  ({pct:.0f}% match)", flush=True)

    print(f"\n  SIM BUCKET BREAKDOWN (Gemini labels):", flush=True)
    print(f"  {'Bucket':<12} {'match=1':>8} {'nomatch=0':>10} {'match%':>8}", flush=True)
    print(f"  {'─'*42}", flush=True)
    for b, counts in bucket_stats.items():
        total_b = counts['gemini_1'] + counts['gemini_0']
        pct     = 100 * counts['gemini_1'] / max(total_b, 1)
        print(f"  {b[0]:.2f}-{b[1]:.2f}     {counts['gemini_1']:>8,} {counts['gemini_0']:>10,} "
              f"{pct:>7.0f}%", flush=True)

    print(f"\n  HEURISTIC AGREEMENT:", flush=True)
    print(f"  Gemini agreed with pos/neg heuristic: "
          f"{heuristic_agree:,}/{heuristic_total:,} ({agree_rate:.1%})", flush=True)
    print(f"  (pos heuristic expects label=1, neg expects label=0)", flush=True)
    print(f"  Quality note: ~60-80% agreement is healthy for hard pairs.", flush=True)
    print(f"  If <50%, heuristic is unreliable — review gold pairs.", flush=True)

    if len(remaining) > pairs_tonight:
        print(f"\n  ⏭️  Queue not finished — run again tomorrow night", flush=True)
        print(f"     Checkpoint will resume automatically", flush=True)
    print(f"\n  Next: python3 upload_labeled.py --dry-run", flush=True)

if __name__ == "__main__":
    asyncio.run(main())
