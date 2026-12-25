"""
Safe-ish loading of the trained model files (PathSnap).

The models are saved with ``joblib``, which is **pickle**. Loading a pickle can execute arbitrary
code, so only ever load model files you trust. This module adds two cheap guards:

1. **Integrity check.** ``results/model_checksums.sha256`` lists the SHA-256 of the model files that
   are committed to the repository. If a listed file has been modified, loading raises
   :class:`ModelIntegrityError` *before* ``joblib.load`` is called. Regenerate the manifest with
   ``make model-checksums`` after you deliberately retrain.
2. **Caching.** A model is loaded once per process (keyed by path and modification time) instead of
   on every API request.

What this does NOT do: it does not make an untrusted pickle safe. A model file that is not in the
manifest is loaded with a logged warning (or refused when ``PATHSNAP_STRICT_MODELS=1``).
"""

from __future__ import annotations

import hashlib
import logging
import os
import threading
from typing import Any

import joblib

import pathsnap_config as cfg

logger = logging.getLogger("pathsnap.model_io")
STRICT_ENV = "PATHSNAP_STRICT_MODELS"

_cache: dict[tuple[str, int, int], dict[str, Any]] = {}
_lock = threading.Lock()


class ModelIntegrityError(RuntimeError):
    """A model file does not match its recorded SHA-256 (or is unlisted in strict mode)."""


def sha256_file(path: str) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def read_manifest(manifest_path: str | None = None) -> dict[str, str]:
    """Parses ``<sha256>  <filename>`` lines (the format produced by ``sha256sum``)."""
    manifest_path = manifest_path or cfg.MODEL_MANIFEST_PATH
    out: dict[str, str] = {}
    if not os.path.exists(manifest_path):
        return out
    with open(manifest_path) as f:
        for line in f:
            line = line.strip()
            if not line or line.startswith("#"):
                continue
            digest, _, name = line.partition("  ")
            out[os.path.basename(name.strip())] = digest.strip().lower()
    return out


def write_manifest(model_paths: list[str], manifest_path: str | None = None) -> str:
    manifest_path = manifest_path or cfg.MODEL_MANIFEST_PATH
    lines = ["# SHA-256 of the committed model files. Regenerate with `make model-checksums` after retraining."]
    lines += [f"{sha256_file(p)}  {os.path.basename(p)}" for p in sorted(model_paths)]
    with open(manifest_path, "w") as f:
        f.write("\n".join(lines) + "\n")
    return manifest_path


def verify_model_file(path: str, manifest_path: str | None = None) -> bool:
    """Returns True when the file is listed and matches; False when it is not listed.

    Raises ModelIntegrityError on a mismatch, or when unlisted and ``PATHSNAP_STRICT_MODELS=1``.
    """
    manifest = read_manifest(manifest_path)
    expected = manifest.get(os.path.basename(path))
    if expected is None:
        if os.environ.get(STRICT_ENV) == "1":
            raise ModelIntegrityError(f"{path} is not listed in the model manifest and {STRICT_ENV}=1")
        logger.warning("Loading %s which is not in the model manifest (pickle: only load files you trust).", path)
        return False
    actual = sha256_file(path)
    if actual != expected:
        raise ModelIntegrityError(
            f"{os.path.basename(path)} does not match its recorded SHA-256 (expected {expected[:12]}..., got {actual[:12]}...). "
            "Refusing to unpickle it. If you retrained on purpose, run `make model-checksums`."
        )
    return True


def load_model_bundle(path: str, manifest_path: str | None = None) -> dict[str, Any]:
    """Loads ``{"model", "scaler", "model_name", ...}`` after the integrity check; cached per file version."""
    if not os.path.isfile(path):
        raise FileNotFoundError(f"model file not found: {path}")
    st = os.stat(path)
    key = (os.path.realpath(path), st.st_mtime_ns, st.st_size)
    with _lock:
        if key in _cache:
            return _cache[key]
    verify_model_file(path, manifest_path)
    bundle = joblib.load(path)  # nosec: pickle, guarded by the manifest check above
    if not isinstance(bundle, dict) or "model" not in bundle:
        raise ValueError(f"{path} is not a PathSnap model bundle (expected a dict with a 'model' key)")
    with _lock:
        _cache[key] = bundle
    return bundle


def clear_cache() -> None:
    with _lock:
        _cache.clear()
