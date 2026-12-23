FROM python:3.10-slim-bookworm
RUN apt-get update && apt-get install -y --no-install-recommends libglib2.0-0 tzdata && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY backend/requirements.txt backend/requirements.txt
RUN pip install --no-cache-dir -r backend/requirements.txt gunicorn==23.0.0
COPY backend backend
COPY frontend frontend
COPY models models
ENV TZ=Asia/Kolkata PYTHONUNBUFFERED=1
# One process: the live state and the trackers are kept in memory.
CMD ["sh", "-c", "exec gunicorn --workers 1 --threads 16 --timeout 120 --bind 0.0.0.0:${PORT:-8080} backend.host:app"]
