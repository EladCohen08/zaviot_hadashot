import os, time, json, asyncio, argparse
from collections import deque, Counter
from dotenv import load_dotenv
from google import genai
from google.genai import types

# ── SETUP ────────────────────────────────────────────────────
script_dir = os.path.dirname(os.path.abspath(__file__))
load_dotenv(dotenv_path=os.path.normpath(os.path.join(script_dir, '../../../.env')))
client = genai.Client(api_key=os.getenv("GEMINI_API_KEY"))

# ── SMART RATE LIMITER (ANTI-BURST) ──────────────────────────
class RateLimiter:
    def __init__(self, rpm):
        self.rpm = rpm
        self.calls = deque()
        self.last_call_time = 0
        self.lock = asyncio.Lock()

    async def wait(self):
        async with self.lock:
            now = time.time()
            # Anti-Burst: מגן מפני שליחה של כמה באצ'ים באותה מילי-שנייה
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

# ── GROUND NEWS PROMPT ───────────────────────────────────────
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
    lines = ["תייג את הזוגות הבאים:\n"]
    for i, p in enumerate(batch):
        lines.append(f"זוג {i+1}:\nA: {p['title_a']}\nB: {p['title_b']}")
    return "\n\n".join(lines)

# ── API CALL ─────────────────────────────────────────────────
async def call_gemini(batch, batch_id, rate_limiter, model):
    await rate_limiter.wait()
    prompt = build_prompt(batch)

    for attempt in range(1, 4):
        try:
            resp = await asyncio.to_thread(
                client.models.generate_content,
                model=model,
                contents=prompt,
                config=types.GenerateContentConfig(
                    system_instruction=SYSTEM,
                    response_mime_type='application/json',
                )
            )
            text = resp.text.strip().replace("```json","").replace("```","").strip()
            result = json.loads(text)
            
            if not isinstance(result, list):
                raise ValueError(f"Not a list: {text[:80]}")
            
            return batch_id, result[:len(batch)]

        except Exception as e:
            err = str(e)
            if any(code in err for code in ["429", "503", "500"]):
                wait = 15 * attempt
                print(f"\n  ⚠️  Batch {batch_id+1} server busy, retrying in {wait}s...")
                await asyncio.sleep(wait)
            else:
                print(f"\n  ❌ Batch {batch_id+1} fatal error: {err[:80]}")
                return batch_id, None

    return batch_id, None

# ── MAIN ORCHESTRATOR ────────────────────────────────────────
async def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--batch', type=int, default=10, help='Batch size (default 10)')
    parser.add_argument('--model', type=str, default="gemini-2.5-pro", help='Model name')
    args = parser.parse_args()

    json_path = os.path.normpath(os.path.join(script_dir, '../all_pairs.json'))
    with open(json_path, 'r', encoding='utf-8') as f:
        all_data = json.load(f)

    TEST_POOL = [p for p in all_data if p.get('bucket') == 'gold']
    print(f"\n🚀 GROUND NEWS RELABEL AUDIT")
    print(f"   {len(TEST_POOL)} pairs → {args.model} | Batch Size: {args.batch}")

    total_start_time = time.time()

    # ── CHECKPOINT SYSTEM ──
    checkpoint_file = os.path.join(script_dir, 'audit_checkpoint.json')
    saved_results = {}
    file_lock = asyncio.Lock()
    
    if os.path.exists(checkpoint_file):
        try:
            with open(checkpoint_file, 'r', encoding='utf-8') as f:
                saved_results = json.load(f)
            print(f"   💾 Found checkpoint! Resuming with {len(saved_results)} pairs.")
        except:
            print("   ⚠️ Checkpoint corrupted. Fresh start.")

    batches = [TEST_POOL[i:i+args.batch] for i in range(0, len(TEST_POOL), args.batch)]
    rate_limiter = RateLimiter(rpm=90)
    semaphore = asyncio.Semaphore(5)

    async def process_batch(batch, idx):
        batch_ids = [str(p['id']) for p in batch]
        if all(bid in saved_results for bid in batch_ids):
            return idx, [saved_results[bid] for bid in batch_ids]

        async with semaphore:
            print(f"  ▶ Batch {idx+1}/{len(batches)} started...")
            start = time.time()
            batch_id, preds = await call_gemini(batch, idx, rate_limiter, args.model)
            elapsed = time.time() - start
            
            if preds:
                while len(preds) < len(batch): preds.append(2)
                async with file_lock:
                    for p, pred in zip(batch, preds):
                        saved_results[str(p['id'])] = pred
                    with open(checkpoint_file, 'w', encoding='utf-8') as f:
                        json.dump(saved_results, f)
                print(f"  ✅ Batch {idx+1} done in {elapsed:.1f}s")
            else:
                preds = [2] * len(batch)
                print(f"  ❌ Batch {idx+1} FAILED")
            return batch_id, preds

    tasks = [asyncio.create_task(process_batch(batch, idx)) for idx, batch in enumerate(batches)]
    raw_results = await asyncio.gather(*tasks)
    raw_results.sort(key=lambda x: x[0])
    
    all_preds = []
    for r in raw_results: all_preds.extend(r[1])

    # ── SUMMARY ──
    agreements, disagreements = [], []
    for pair, pred in zip(TEST_POOL, all_preds):
        item = {**pair, "ai_guess": int(pred)}
        if int(pred) == pair['label']: agreements.append(item)
        else: disagreements.append(item)

    total_time = time.time() - total_start_time
    agreement_rate = len(agreements) / len(TEST_POOL) if TEST_POOL else 0

    print(f"\n{'='*60}")
    print(f"  RESULTS (Total Time: {total_time:.1f}s)")
    print(f"{'='*60}")
    print(f"  Agreement: {len(agreements)}/{len(TEST_POOL)} ({agreement_rate:.1%})")

    ai1_db0 = [d for d in disagreements if d['ai_guess']==1 and d['label']==0] 
    ai0_db1 = [d for d in disagreements if d['ai_guess']==0 and d['label']==1]

    out_path = os.path.join(script_dir, 'relabel_review.txt')
    with open(out_path, 'w', encoding='utf-8') as f:
        f.write(f"ZAVIOT RELABEL REVIEW | Agreement: {agreement_rate:.1%}\n")
        f.write(f"Total time: {total_time:.1f}s | Batch Size: {args.batch}\n\n")
        
        f.write("⬆️ SECTION 1: AI=1, DB=0\n")
        for item in sorted(ai1_db0, key=lambda x: x.get('category','')):
            f.write(f"[ID: {item['id']}] {item['category']} | sim={item['bge_sim']:.3f}\n")
            f.write(f"  A: {item['title_a']}\n  B: {item['title_b']}\n\n")

        f.write("\n⬇️ SECTION 2: AI=0, DB=1\n")
        for item in sorted(ai0_db1, key=lambda x: x.get('category','')):
            f.write(f"[ID: {item['id']}] {item['category']} | sim={item['bge_sim']:.3f}\n")
            f.write(f"  A: {item['title_a']}\n  B: {item['title_b']}\n\n")

    print(f"📄 Full review written to: relabel_review.txt")

if __name__ == "__main__":
    asyncio.run(main())
