import os
import re
import httpx
from contextlib import asynccontextmanager
from fastapi import FastAPI, HTTPException
from pydantic import BaseModel
import uvicorn
import numpy as np
from fastembed import TextEmbedding
import torch
import onnxruntime as ort
from optimum.onnxruntime import ORTModelForSequenceClassification
from transformers import AutoTokenizer

# --- Config ---
CROSS_MODEL_PATH = os.environ.get("CROSS_ENCODER_MODEL_PATH", os.path.expanduser("~/projects/zaviot_hadashot/models/zaviot_v4_1_PROD_INT8"))
EMBED_MODEL_NAME = "intfloat/multilingual-e5-large"
PORT = int(os.environ.get("AI_SERVER_PORT", "8000"))
OLLAMA_BASE_URL = os.environ.get("OLLAMA_BASE_URL", "http://localhost:11434")
OLLAMA_MODEL = os.environ.get("OLLAMA_MODEL", "qwen2.5:7b")
PRODUCTION_THRESHOLD = 0.85

state = {}

def clean_hebrew_text(text: str) -> str:
    if not text: return ""
    text = re.sub(r'<[^>]+>', ' ', text)
    text = re.sub(r'\s+', ' ', text).strip()
    return text

class FastONNXCrossEncoder:
    def __init__(self, model_path):
        self.tokenizer = AutoTokenizer.from_pretrained(model_path)
        import multiprocessing
        sess_options = ort.SessionOptions()
        sess_options.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_ALL
        sess_options.intra_op_num_threads = multiprocessing.cpu_count()
        self.model = ORTModelForSequenceClassification.from_pretrained(
            model_path,
            file_name="model_quantized.onnx",
            session_options=sess_options
        )

    def predict(self, pairs):
        inputs = self.tokenizer(pairs, padding=True, truncation=True, max_length=160, return_tensors="pt")
        with torch.no_grad():
            outputs = self.model(**inputs)
            logits = outputs.logits.squeeze(-1)
            scores = torch.sigmoid(logits).tolist()
            if not isinstance(scores, list):
                scores = [scores]
            return scores

@asynccontextmanager
async def lifespan(app: FastAPI):
    print(f"[AI-SERVER] Starting up...")
    print(f"[AI-SERVER] Loading Fast ONNX Cross-Encoder: {CROSS_MODEL_PATH}")
    state["cross_encoder"] = FastONNXCrossEncoder(CROSS_MODEL_PATH)
    print(f"[AI-SERVER] Loading Embedder: {EMBED_MODEL_NAME}")
    state["embedder"] = TextEmbedding(model_name=EMBED_MODEL_NAME)
    print(f"[AI-SERVER] Warming up models...")
    state["cross_encoder"].predict([["Warmup Title", "Warmup body text to wake the model up."]])
    list(state["embedder"].embed(["Warming up the embedder too."]))
    print(f"[AI-SERVER] Checking Ollama availability ({OLLAMA_BASE_URL}, model: {OLLAMA_MODEL})...")
    try:
        async with httpx.AsyncClient(timeout=5.0) as client:
            r = await client.get(f"{OLLAMA_BASE_URL}/api/tags")
            models = [m["name"] for m in r.json().get("models", [])]
            if any(OLLAMA_MODEL in m for m in models):
                print(f"[AI-SERVER] Ollama ready — model {OLLAMA_MODEL} found")
            else:
                print(f"[AI-SERVER] WARNING: Ollama running but model {OLLAMA_MODEL} not found. Run: ollama pull {OLLAMA_MODEL}")
    except Exception as e:
        print(f"[AI-SERVER] WARNING: Ollama not reachable ({e}). /summarize endpoint will fail.")
    print(f"[AI-SERVER] Ready on port {PORT}")
    yield
    state.clear()

app = FastAPI(title="Zaviot AI Service", lifespan=lifespan)

# --- Schemas ---
class ScoreRequest(BaseModel):
    pairs: list[list[str]]

class EmbedRequest(BaseModel):
    texts: list[str]

class SummarizeRequest(BaseModel):
    prompt: str

class ScoreResponse(BaseModel):
    scores: list[float]

class EmbedResponse(BaseModel):
    embeddings: list[list[float]]

class SummarizeResponse(BaseModel):
    summary: str

# --- Endpoints ---

@app.get("/health")
async def health():
    ollama_ok = False
    try:
        async with httpx.AsyncClient(timeout=3.0) as client:
            r = await client.get(f"{OLLAMA_BASE_URL}/api/tags")
            ollama_ok = r.status_code == 200
    except Exception:
        pass
    return {
        "status": "ok",
        "models": ["onnx-cross-encoder", "fastembed-e5-large", OLLAMA_MODEL],
        "ollama": "ok" if ollama_ok else "unavailable"
    }

@app.post("/score", response_model=ScoreResponse)
def score(request: ScoreRequest):
    model = state["cross_encoder"]
    raw_scores = model.predict(request.pairs)
    return ScoreResponse(scores=[float(s) for s in raw_scores])

@app.post("/embed", response_model=EmbedResponse)
def embed(request: EmbedRequest):
    if not request.texts:
        return EmbedResponse(embeddings=[])
    cleaned_texts = [clean_hebrew_text(t) for t in request.texts]
    formatted_texts = [f"passage: {t}" for t in cleaned_texts]
    embedder: TextEmbedding = state["embedder"]
    embeddings_gen = embedder.embed(formatted_texts)
    results = []
    for vec in embeddings_gen:
        vec = vec / np.linalg.norm(vec)
        results.append(list(map(float, vec)))
    print(f"[AI-SERVER] Embedded batch of {len(request.texts)}")
    return EmbedResponse(embeddings=results)

@app.post("/summarize", response_model=SummarizeResponse)
async def summarize(request: SummarizeRequest):
    try:
        async with httpx.AsyncClient(timeout=120.0) as client:
            response = await client.post(
                f"{OLLAMA_BASE_URL}/api/generate",
                json={
                    "model": OLLAMA_MODEL,
                    "prompt": request.prompt,
                    "stream": False
                }
            )
            if response.status_code != 200:
                raise HTTPException(status_code=502, detail=f"Ollama returned {response.status_code}")
            data = response.json()
            return SummarizeResponse(summary=data["response"].strip())
    except httpx.TimeoutException:
        raise HTTPException(status_code=504, detail="Ollama timed out")
    except httpx.RequestError as e:
        raise HTTPException(status_code=502, detail=f"Ollama unreachable: {e}")

if __name__ == "__main__":
    uvicorn.run(app, host="0.0.0.0", port=PORT, reload=False, workers=1)