# zaviot-pipeline: one batch run per container start.
#   docker build -t zaviot-pipeline pipeline/
#   docker run --rm -e DATABASE_URL=... -e GEMINI_API_KEY=... -v zaviot-models:/models zaviot-pipeline
# The bge-m3 weights (~2.3 GB) download into /models on first run; mount a volume to keep them,
# or build with --build-arg BAKE_MODEL=1 to put them in the image.
FROM python:3.12-slim

COPY --from=ghcr.io/astral-sh/uv:0.12.0 /uv /bin/uv
ENV UV_COMPILE_BYTECODE=1 \
    UV_LINK_MODE=copy \
    UV_PYTHON_DOWNLOADS=never \
    HF_HOME=/models \
    PYTHONUNBUFFERED=1
WORKDIR /app

COPY pyproject.toml uv.lock README.md ./
RUN uv sync --locked --no-dev --no-install-project
COPY src ./src
RUN uv sync --locked --no-dev

ARG BAKE_MODEL=0
RUN if [ "$BAKE_MODEL" = "1" ]; then \
      uv run --no-sync python -c "from sentence_transformers import SentenceTransformer as S; S('BAAI/bge-m3')"; \
    fi

RUN useradd --create-home --uid 10001 pipeline && mkdir -p /models && chown pipeline /models
USER pipeline
ENTRYPOINT ["uv", "run", "--no-sync", "zaviot-pipeline"]
CMD ["run", "--trigger", "docker"]
