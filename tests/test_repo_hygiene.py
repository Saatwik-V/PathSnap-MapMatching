"""Repository hygiene: no secrets, no machine-specific paths, no tracked junk, links resolve, Docker files sane."""

import os
import re
import shutil
import subprocess
import urllib.parse

import pytest
import yaml

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def tracked_files():
    out = subprocess.run(["git", "ls-files", "--cached", "--others", "--exclude-standard"], cwd=ROOT, capture_output=True, text=True)
    if out.returncode != 0:
        pytest.skip("not a git checkout")
    return [f for f in out.stdout.splitlines() if os.path.isfile(os.path.join(ROOT, f))]


def test_secret_scan_passes_on_the_repository():
    r = subprocess.run(["bash", "scripts/check-no-secrets.sh"], cwd=ROOT, capture_output=True, text=True)
    assert r.returncode == 0, r.stdout + r.stderr


def test_secret_scan_bites_on_planted_secrets(tmp_path):
    """The scanner must fail on a fake key, a private-key block and a .env file (copy of the script in an empty folder)."""
    (tmp_path / "scripts").mkdir()
    shutil.copy(os.path.join(ROOT, "scripts", "check-no-secrets.sh"), tmp_path / "scripts")
    run = lambda: subprocess.run(["bash", "scripts/check-no-secrets.sh"], cwd=tmp_path, capture_output=True, text=True)  # noqa: E731
    assert run().returncode == 0
    (tmp_path / "a.py").write_text('API_KEY = "' + "abcd1234" + 'efgh5678ijkl"\n')  # built from pieces so this file itself passes the scan
    assert run().returncode == 1
    (tmp_path / "a.py").write_text("x = 1\n")
    (tmp_path / "k.txt").write_text("-----BEGIN RSA " + "PRIVATE KEY-----\nabc\n")
    assert run().returncode == 1
    (tmp_path / "k.txt").unlink()
    (tmp_path / ".env").write_text("A=b\n")
    assert run().returncode == 1
    (tmp_path / ".env").unlink()
    (tmp_path / "ok.py").write_text('password = os.environ["PASSWORD"]\nsecret = "change-me-please"\n')
    assert run().returncode == 0  # reading from the environment and obvious placeholders are fine


def test_no_raw_course_files_are_tracked():
    """The raw course data (.track/.nodes/.arcs/.route, 'Student folder/') must never be committed; only hashes of them are published."""
    bad = [f for f in tracked_files() if re.search(r"\.(track|nodes|arcs|route)$", f) or f.startswith(("Student folder/", "PathSnap_student_materials/"))]
    assert bad == []


def test_no_junk_or_secret_files_are_tracked():
    bad = [f for f in tracked_files() if re.search(r"(\.DS_Store|__pycache__|\.pyc$|\.o$|\.so$|(^|/)\.env($|\.)|\.pem$|\.key$)", f)]
    assert bad == []


def test_gitignore_covers_the_important_patterns():
    gi = open(os.path.join(ROOT, ".gitignore")).read().splitlines()
    for pattern in (".env", ".env.*", "*.pem", "*.key", "__pycache__/", "*.py[cod]", ".DS_Store", "data/", ".pytest_cache/", ".coverage", "venv/", ".venv/"):
        assert pattern in gi, pattern


def test_no_machine_specific_paths_in_code_or_docs():
    pat = re.compile(r"C:\\Users|/Users/[A-Za-z]|/home/[a-z]+/")
    offenders = []
    for f in tracked_files():
        if f.endswith((".py", ".md", ".sh", ".yml", ".yaml", ".toml", ".txt")) and f not in ("tests/test_repo_hygiene.py", "docs/00-gap-analysis.md", "docs/02-what-changed.md"):  # the gap analysis quotes the old paths as evidence
            text = open(os.path.join(ROOT, f), errors="ignore").read()
            if f.startswith("report/") and f.endswith(".md"):
                continue  # the technical report quotes a terminal log; checked separately by the link test
            if pat.search(text):
                offenders.append(f)
    assert offenders == []


def test_relative_markdown_links_resolve():
    broken = []
    for f in tracked_files():
        if not f.endswith(".md") or f.startswith("report/"):
            continue
        base = os.path.dirname(os.path.join(ROOT, f))
        text = open(os.path.join(ROOT, f), encoding="utf-8").read()
        for target in re.findall(r"\]\(([^)\s]+)\)", text):
            if re.match(r"(https?:|mailto:|#)", target):
                continue
            path = urllib.parse.unquote(target.split("#")[0])
            if path and not os.path.exists(os.path.join(base, path)):
                broken.append((f, target))
    assert broken == []


def test_readme_asset_references_exist():
    text = open(os.path.join(ROOT, "README.md"), encoding="utf-8").read()
    for ref in re.findall(r'(?:src|srcset)="([^"]+)"', text):
        if not ref.startswith("http"):
            assert os.path.exists(os.path.join(ROOT, ref)), ref


# ---------------------------------------------------------------------------------------- Docker files
def test_dockerfile_follows_basic_rules():
    d = open(os.path.join(ROOT, "Dockerfile")).read()
    assert re.search(r"^FROM python:3\.\d+-slim", d, re.M)  # pinned minor version, not :latest
    assert ":latest" not in d
    assert re.search(r"^USER (?!root)\S+", d, re.M), "must not run as root"
    assert "HEALTHCHECK" in d and "/health" in d
    assert "requirements-lock.txt" in d and "requirements-dev" not in d
    assert not re.search(r"(?i)(password|secret|token|api[_-]?key)\s*=", d)
    assert "PATHSNAP_DATA_DIR=/data" in d  # datasets are mounted, not baked in
    for line in d.splitlines():  # every COPY source must exist in the repository
        m = re.match(r"COPY (?!--)(.+) (\S+)$", line)
        if m:
            for src in m.group(1).split():
                assert os.path.exists(os.path.join(ROOT, src)), f"COPY source missing: {src}"


def test_compose_file_is_valid_and_locked_down():
    c = yaml.safe_load(open(os.path.join(ROOT, "docker-compose.yml")))
    api = c["services"]["api"]
    assert api["build"] == "." and api["read_only"] is True and api["cap_drop"] == ["ALL"]
    assert api["ports"] == ["127.0.0.1:8000:8000"]
    assert api["volumes"][0].endswith(":/data:ro")
    assert "no-new-privileges:true" in api["security_opt"]
    assert not any(re.search(r"(?i)password|secret|token|key", k) for k in api["environment"])


def test_dockerignore_keeps_data_and_env_out_of_the_image():
    ig = open(os.path.join(ROOT, ".dockerignore")).read().split()
    assert {".env", "data", ".git"} <= set(ig)


# ---------------------------------------------------------------------------------------- dependencies
def test_runtime_lock_is_fully_pinned_and_covers_requirements():
    lock = [ln.strip() for ln in open(os.path.join(ROOT, "requirements-lock.txt")) if ln.strip() and not ln.startswith("#")]
    assert all("==" in ln for ln in lock)
    locked = {re.split(r"==", ln)[0].lower() for ln in lock}
    req = [re.split(r"[<>=\[]", ln.strip())[0].lower() for ln in open(os.path.join(ROOT, "requirements.txt")) if ln.strip() and not ln.startswith(("#", " "))]
    assert set(req) <= locked, set(req) - locked


def test_dev_requirements_are_pinned():
    for ln in open(os.path.join(ROOT, "requirements-dev.txt")):
        ln = ln.split("#")[0].strip()
        if ln:
            assert "==" in ln, ln
