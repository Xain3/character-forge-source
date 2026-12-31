FROM node:24-alpine AS frontend
WORKDIR /build
COPY frontend/package*.json ./
RUN npm ci --no-audit --no-fund
COPY frontend/ ./
RUN npm run build
FROM python:3.12-slim
WORKDIR /app
COPY --from=ghcr.io/astral-sh/uv:latest /uv /usr/local/bin/uv
COPY pyproject.toml uv.lock LICENSE.md ./
RUN uv sync --locked --no-dev --no-install-project
ENV PATH=/app/.venv/bin:$PATH
COPY backend/ backend/
COPY --from=frontend /build/dist frontend/dist
ENV DATA_DIR=/app/data
WORKDIR /app/backend
CMD ["sh", "-c", "alembic upgrade head && exec uvicorn app.main:app --host 0.0.0.0 --port 8000"]
