"""Rewrites results/model_checksums.sha256 for the committed model files (run via `make model-checksums`).

Run this only after YOU retrained a model on purpose; the manifest is what stops a silently modified
pickle from being loaded by the API."""

import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import model_io
import pathsnap_config as cfg

if __name__ == "__main__":
    models = [p for p in (cfg.TUNED_MODEL_PATH, cfg.BASELINE_MODEL_PATH) if os.path.exists(p)]
    out = model_io.write_manifest(models)
    print(open(out).read())
