# Zaviot AI Server

Provides embeddings, cross-encoder scoring, and Hebrew summarization (via Ollama) for the scraper pipeline.

## Install

From this directory:

```bash
python3 -m venv venv
source venv/bin/activate   # or `venv\Scripts\activate` on Windows
pip install -r requirements.txt
```

## Run

1. Start **Ollama** and pull the model (if you use summarization):
   ```bash
   ollama pull qwen2.5:7b
   ollama serve
   ```

2. Start the AI server:
   ```bash
  python server.py
  ```
   Listens on `http://localhost:8000` by default. Override with `AI_SERVER_PORT`.

## Env (optional)

- `AI_SERVER_PORT` — default `8000`
- `OLLAMA_BASE_URL` — default `http://localhost:11434` (used by `/summarize`)
- `OLLAMA_MODEL` — default `qwen2.5:7b`
- `CROSS_ENCODER_MODEL_PATH` — path to ONNX cross-encoder model
- `EMBED_MODEL_NAME` — default `intfloat/multilingual-e5-large`

## Scraper

The scraper calls this server for summarization. Set `AI_SERVER_URL` (e.g. `http://localhost:8000`) if the server runs elsewhere.
