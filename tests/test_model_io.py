"""Model loading guard (model_io.py): SHA-256 manifest, tamper detection, caching, strict mode."""

import joblib
import pytest
from sklearn.dummy import DummyClassifier

import model_io
import pathsnap_config as cfg


@pytest.fixture(autouse=True)
def fresh_cache():
    model_io.clear_cache()
    yield
    model_io.clear_cache()


def save(path, name="m"):
    clf = DummyClassifier(strategy="prior").fit([[0], [1]], [0, 1])
    joblib.dump({"model": clf, "scaler": None, "model_name": name}, path)


def test_sha256_matches_known_value(tmp_path):
    p = tmp_path / "f.bin"
    p.write_bytes(b"abc")
    assert model_io.sha256_file(str(p)) == "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"  # standard test vector


def test_committed_models_match_the_committed_manifest():
    manifest = model_io.read_manifest()
    assert set(manifest) == {"best_model.joblib", "best_tuned_model.joblib"}
    for path in (cfg.TUNED_MODEL_PATH, cfg.BASELINE_MODEL_PATH):
        assert model_io.verify_model_file(path) is True


def test_listed_model_loads_and_is_cached(tmp_path):
    m = tmp_path / "a.joblib"
    save(m)
    man = tmp_path / "sums"
    model_io.write_manifest([str(m)], str(man))
    b1 = model_io.load_model_bundle(str(m), str(man))
    b2 = model_io.load_model_bundle(str(m), str(man))
    assert b1 is b2  # second call is served from the cache, not re-unpickled
    assert b1["model_name"] == "m"


def test_modified_file_is_refused_before_unpickling(tmp_path, monkeypatch):
    m = tmp_path / "a.joblib"
    save(m)
    man = tmp_path / "sums"
    model_io.write_manifest([str(m)], str(man))
    with open(m, "ab") as f:
        f.write(b"x")
    called = []
    monkeypatch.setattr(model_io.joblib, "load", lambda p: called.append(p))
    with pytest.raises(model_io.ModelIntegrityError, match="SHA-256"):
        model_io.load_model_bundle(str(m), str(man))
    assert called == []  # joblib.load (pickle) was never reached


def test_changed_file_is_not_served_from_a_stale_cache(tmp_path):
    m = tmp_path / "a.joblib"
    man = tmp_path / "sums"
    save(m, "first")
    model_io.write_manifest([str(m)], str(man))
    assert model_io.load_model_bundle(str(m), str(man))["model_name"] == "first"
    save(m, "second-longer-name")
    with pytest.raises(model_io.ModelIntegrityError):  # cache key includes mtime and size, so the new bytes are checked
        model_io.load_model_bundle(str(m), str(man))


def test_unlisted_file_loads_with_a_warning_but_not_in_strict_mode(tmp_path, monkeypatch, caplog):
    m = tmp_path / "unlisted.joblib"
    save(m)
    man = tmp_path / "empty-manifest"
    man.write_text("# nothing listed\n")
    with caplog.at_level("WARNING", logger="pathsnap.model_io"):
        assert model_io.load_model_bundle(str(m), str(man))["model_name"] == "m"
    assert "not in the model manifest" in caplog.text
    model_io.clear_cache()
    monkeypatch.setenv(model_io.STRICT_ENV, "1")
    with pytest.raises(model_io.ModelIntegrityError, match="not listed"):
        model_io.load_model_bundle(str(m), str(man))


def test_missing_file_and_wrong_shape(tmp_path):
    with pytest.raises(FileNotFoundError):
        model_io.load_model_bundle(str(tmp_path / "nope.joblib"))
    bad = tmp_path / "bad.joblib"
    joblib.dump([1, 2, 3], bad)
    man = tmp_path / "sums"
    model_io.write_manifest([str(bad)], str(man))
    with pytest.raises(ValueError, match="not a PathSnap model bundle"):
        model_io.load_model_bundle(str(bad), str(man))


def test_manifest_parser_ignores_comments_and_blank_lines(tmp_path):
    man = tmp_path / "sums"
    man.write_text("# comment\n\n" + "a" * 64 + "  x.joblib\n")
    assert model_io.read_manifest(str(man)) == {"x.joblib": "a" * 64}
    assert model_io.read_manifest(str(tmp_path / "missing")) == {}
