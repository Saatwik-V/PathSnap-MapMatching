# PathSnap API image. NOT built or run by the author (no Docker daemon in the authoring sandbox); reviewed by hand and
# by tests/test_docker_files.py. Build:  docker build -t pathsnap-api .
FROM python:3.13-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    PATHSNAP_DATA_DIR=/data

WORKDIR /app

# Runtime dependencies only (no pytest/ruff/playwright). The lock file pins the versions the project was tested with.
COPY requirements-lock.txt .
RUN pip install -r requirements-lock.txt

# Code and the committed model + checksum manifest. Datasets are NOT baked in: mount them at /data (see docker-compose.yml).
COPY pathsnap_config.py model_io.py ./
COPY api ./api
COPY data_processing ./data_processing
COPY feature_engineering ./feature_engineering
COPY hmm_viterbi ./hmm_viterbi
COPY results/best_tuned_model.joblib results/best_model.joblib results/model_checksums.sha256 ./results/
COPY report/PathSnap_Technical_Report.pdf ./report/PathSnap_Technical_Report.pdf

# Run as an unprivileged user.
RUN useradd --create-home --uid 10001 pathsnap && chown -R pathsnap /app
USER pathsnap

EXPOSE 8000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD python -c "import urllib.request,sys; sys.exit(0 if urllib.request.urlopen('http://127.0.0.1:8000/health', timeout=4).status == 200 else 1)"

CMD ["uvicorn", "api.main:app", "--host", "0.0.0.0", "--port", "8000"]
