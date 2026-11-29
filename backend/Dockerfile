# ============================================================
# WavyGo Backend — Production Dockerfile (Multi-Stage)
# ============================================================

# ---- Stage 1: Build Dependencies ----
FROM python:3.12-slim AS builder

WORKDIR /build

# Install build-time system deps (gcc for argon2 C extensions)
RUN apt-get update && apt-get install -y --no-install-recommends \
        gcc \
        libffi-dev \
    && rm -rf /var/lib/apt/lists/*

COPY backend/requirements.txt .

# Install into a virtual env so we can copy it cleanly to runtime stage
RUN python -m venv /opt/venv
ENV PATH="/opt/venv/bin:$PATH"
RUN pip install --no-cache-dir --upgrade pip \
    && pip install --no-cache-dir -r requirements.txt


# ---- Stage 2: Production Runtime ----
FROM python:3.12-slim AS runtime

# Labels for container metadata
LABEL maintainer="WavyGo Engineering <garv@wavygo.in>" \
      org.opencontainers.image.title="wavygo-backend" \
      org.opencontainers.image.description="WavyGo Vendor API — FastAPI Backend" \
      org.opencontainers.image.version="0.1.0"

# Harden: prevent .pyc, force unbuffered logs, set timezone
ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PYTHONPATH=/app \
    TZ=Asia/Kolkata \
    # Uvicorn production settings (overridable at runtime)
    UVICORN_WORKERS=2 \
    UVICORN_PORT=8000

WORKDIR /app

# Install only runtime system deps (no compiler)
RUN apt-get update && apt-get install -y --no-install-recommends \
        curl \
        tini \
        ca-certificates \
    && rm -rf /var/lib/apt/lists/* \
    # Create non-root user
    && groupadd --gid 1000 wavygo \
    && useradd --uid 1000 --gid wavygo --shell /bin/bash --create-home wavygo

# Copy pre-built virtual env from builder (no gcc in this image!)
COPY --from=builder /opt/venv /opt/venv
ENV PATH="/opt/venv/bin:$PATH"

# Copy application source
COPY backend/app /app/app
COPY backend/.env.example /app/.env.example

# Create uploads directory with correct permissions
RUN mkdir -p /app/uploads && chown -R wavygo:wavygo /app

# Drop to non-root user
USER wavygo

EXPOSE ${UVICORN_PORT}

# Health check
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
    CMD curl -sf http://localhost:${UVICORN_PORT}/api/v1/health || exit 1

# Use tini as PID 1 for proper signal handling (graceful shutdown)
ENTRYPOINT ["tini", "--"]

# Start Uvicorn with configurable workers
CMD ["sh", "-c", "uvicorn app.main:app --host 0.0.0.0 --port ${UVICORN_PORT} --workers ${UVICORN_WORKERS} --access-log --proxy-headers --forwarded-allow-ips '*'"]
