import os
import re
from contextlib import asynccontextmanager
from fastapi import FastAPI, HTTPException
from pydantic import BaseModel
import uvicorn
import numpy as np
from sentence_transformers import SentenceTransformer
import torch
import onnxruntime as ort
from optimum.onnxruntime import ORTModelForSequenceClassification
from transformers import AutoTokenizer
import leidenalg
import igraph as ig

# --- Config ---
CROSS_MODEL_PATH = os.environ.get("CROSS_ENCODER_MODEL_PATH", os.path.expanduser("~/projects/zaviot_hadashot/models/zaviot_v4_1_PROD_INT8"))
EMBED_MODEL_PATH = os.environ.get("EMBED_MODEL_PATH", os.path.expanduser("~/projects/zaviot_hadashot/models/zaviot-e5-large-distilled-final"))
PORT = int(os.environ.get("AI_SERVER_PORT", "8000"))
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
    print(f"[AI-SERVER] Loading Embedder: {EMBED_MODEL_PATH}")
    state["embedder"] = SentenceTransformer(EMBED_MODEL_PATH)
    print(f"[AI-SERVER] Warming up models...")
    state["cross_encoder"].predict([["Warmup Title", "Warmup body text to wake the model up."]])
    state["embedder"].encode(["Warming up the embedder too."], normalize_embeddings=True)
    print(f"[AI-SERVER] Ready on port {PORT}")
    yield
    state.clear()

app = FastAPI(title="Zaviot AI Service", lifespan=lifespan)

# --- Schemas ---
class ScoreRequest(BaseModel):
    pairs: list[list[str]]

class EmbedRequest(BaseModel):
    texts: list[str]

class ScoreResponse(BaseModel):
    scores: list[float]

class EmbedResponse(BaseModel):
    embeddings: list[list[float]]

class ClusterRequest(BaseModel):
    nodes: list[str]                          # node keys e.g. ["article:abc", "article:def"]
    edges: list[tuple[str, str, float]]       # [nodeKeyA, nodeKeyB, weight]
    resolution: float = 0.06                  # CPM resolution parameter — higher = smaller clusters
    n_iterations: int = 10                    # more iterations = more stable result
    seed: int = 42

class ClusterResponse(BaseModel):
    communities: dict[str, int]               # nodeKey → community id (0-indexed)
    n_communities: int
    n_singletons: int                         # communities with only 1 node

# --- Endpoints ---

@app.get("/health")
async def health():
    return {
        "status": "ok",
        "models": ["onnx-cross-encoder", "zaviot-e5-large-distilled-final", "leiden-cpm"],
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
    embedder: SentenceTransformer = state["embedder"]
    embeddings = embedder.encode(formatted_texts, normalize_embeddings=True, batch_size=32, show_progress_bar=False)
    results: list[list[float]] = [list(map(float, vec)) for vec in embeddings]
    print(f"[AI-SERVER] Embedded batch of {len(request.texts)}")
    return EmbedResponse(embeddings=results)

@app.post("/cluster", response_model=ClusterResponse)
def cluster(request: ClusterRequest):
    """
    Run Leiden CPM community detection on a weighted undirected graph.

    Why Leiden CPM over Louvain:
    - Louvain has a resolution limit — merges small 2-article stories into big blobs
    - CPM judges each cluster on its own internal density, independent of graph size
    - Leiden guarantees well-connected communities (Louvain does not)
    - leidenalg is a C extension — fastest available implementation
    """
    if not request.nodes:
        return ClusterResponse(communities={}, n_communities=0, n_singletons=0)

    # Map node keys to integer indices (igraph uses integers)
    node_to_idx = {key: i for i, key in enumerate(request.nodes)}

    # Build igraph undirected graph
    g = ig.Graph(n=len(request.nodes), directed=False)
    g.vs["name"] = request.nodes

    valid_edges = []
    valid_weights = []
    seen_edges: set[tuple[int, int]] = set()

    for key_a, key_b, weight in request.edges:
        if key_a not in node_to_idx or key_b not in node_to_idx:
            continue
        i, j = node_to_idx[key_a], node_to_idx[key_b]
        if i == j:
            continue
        # Deduplicate (undirected — (i,j) and (j,i) are the same edge)
        edge_key = (min(i, j), max(i, j))
        if edge_key in seen_edges:
            continue
        seen_edges.add(edge_key)
        valid_edges.append((i, j))
        valid_weights.append(float(weight))

    if valid_edges:
        g.add_edges(valid_edges)
        g.es["weight"] = valid_weights

    # Run Leiden CPM
    # CPMVertexPartition: every community must have internal edge density > resolution_parameter.
    # With edge weights 0.82–1.0 and resolution 0.06, this is permissive —
    # Leiden finds natural density boundaries rather than forcing splits.
    partition = leidenalg.find_partition(
        g,
        leidenalg.CPMVertexPartition,
        weights="weight" if valid_edges else None,
        resolution_parameter=request.resolution,
        n_iterations=request.n_iterations,
        seed=request.seed,
    )

    # Map integer vertex indices back to node keys
    communities: dict[str, int] = {}
    community_sizes: dict[int, int] = {}

    for comm_id, members in enumerate(partition):
        community_sizes[comm_id] = len(members)
        for vertex_idx in members:
            communities[request.nodes[vertex_idx]] = comm_id

    n_singletons = sum(1 for size in community_sizes.values() if size == 1)

    print(
        f"[AI-SERVER] Leiden CPM: {len(request.nodes)} nodes, {len(valid_edges)} edges "
        f"→ {len(community_sizes)} communities ({n_singletons} singletons)"
    )

    return ClusterResponse(
        communities=communities,
        n_communities=len(community_sizes),
        n_singletons=n_singletons,
    )

if __name__ == "__main__":
    uvicorn.run(app, host="0.0.0.0", port=PORT, reload=False, workers=1)