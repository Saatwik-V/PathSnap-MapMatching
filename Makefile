# One-command entry points. Run `make help`. Everything runs from the repository root.
PY      ?= python3
VENV    ?= .venv
BIN     := $(VENV)/bin
TRIP    ?= 00000007
PORT    ?= 8000
TOY_DIR ?= data/toy

.DEFAULT_GOAL := help
.PHONY: help setup test test-fast lint typecheck secrets check story-data reproduce-small verify-numbers toy-data api ui \
        demo-map demo-screenshot model-checksums docker-build clean

help:  ## list the targets
	@grep -E '^[a-z-]+:.*##' $(MAKEFILE_LIST) | awk 'BEGIN{FS=":.*## "}{printf "  make %-18s %s\n", $$1, $$2}'

setup:  ## create .venv and install the exact tested dependencies (Python 3.12+; developed on 3.13)
	$(PY) -m venv $(VENV)
	$(BIN)/pip install --upgrade pip
	$(BIN)/pip install -r requirements-lock.txt -r requirements-dev.txt

test:  ## run the whole pytest suite (about 20 s, needs no dataset)
	$(BIN)/python -m pytest tests

test-fast:  ## skip the tests marked slow
	$(BIN)/python -m pytest tests -m "not slow"

lint:  ## ruff
	$(BIN)/ruff check .

typecheck:  ## mypy on the config, API and scripts
	$(BIN)/mypy

secrets:  ## offline secret scan
	./scripts/check-no-secrets.sh

check: lint typecheck secrets test  ## everything CI runs

story-data:  ## maintainer: rebuild the story data from the raw course files (PATHSNAP_STUDENT_DIR=.../student_test), then index.json and summary.json
	@test -n "$$PATHSNAP_STUDENT_DIR" || { echo "set PATHSNAP_STUDENT_DIR to the course folder student_test"; exit 2; }
	$(BIN)/python scripts/build_story_data.py
	$(BIN)/python scripts/build_replay_data.py

reproduce-small:  ## re-score the committed model on committed features, verify README numbers, tiny grouped CV (about 20 s)
	$(BIN)/python scripts/reproduce_small.py

verify-numbers:  ## recompute the README headline numbers and rewrite docs/results/headline-numbers.md
	$(BIN)/python scripts/verify_headline_numbers.py --write docs/results/headline-numbers.md

toy-data:  ## write a SYNTHETIC dataset to data/toy (git-ignored) so the API can run without the course data
	$(BIN)/python pathsnap_toy.py --out $(TOY_DIR)

api: toy-data  ## start the API on the synthetic data (open http://localhost:$(PORT)/docs); use PATHSNAP_DATA_DIR=... to serve real data
	PATHSNAP_DATA_DIR=$${PATHSNAP_DATA_DIR:-$(TOY_DIR)} $(BIN)/uvicorn api.main:app --host 127.0.0.1 --port $(PORT)

ui:  ## Streamlit evaluator interface (needs the API running; reads trip files locally to draw the map)
	$(BIN)/streamlit run ui/app.py

demo-map:  ## build the offline HTML trip viewer from the committed results (TRIP=00000007)
	$(BIN)/python scripts/build_demo_map.py --trip $(TRIP) --out docs/demo/pathsnap_demo_trip_$(TRIP).html

demo-screenshot: demo-map  ## render the viewer to PNG with Playwright (needs `playwright install chromium`)
	$(BIN)/python scripts/screenshot_demo.py --html docs/demo/pathsnap_demo_trip_$(TRIP).html --out docs/demo/pathsnap_demo_trip_$(TRIP).png --hash mistake

model-checksums:  ## rewrite results/model_checksums.sha256 (only after you retrained on purpose)
	$(BIN)/python scripts/update_model_checksums.py

docker-build:  ## build the API image (not executed by the author: no Docker daemon was available)
	docker build -t pathsnap-api .

clean:  ## remove caches and build output (keeps .venv and data/)
	rm -rf build .pytest_cache .ruff_cache .mypy_cache .coverage htmlcov
	find . -name __pycache__ -not -path './.venv/*' -type d -prune -exec rm -rf {} +
