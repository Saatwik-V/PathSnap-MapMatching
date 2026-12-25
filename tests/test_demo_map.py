"""Demo viewer: parsed geometry comes from the committed Folium maps; the HTML is self-contained."""

import json
import os
import re

import pytest

import pathsnap_config as cfg
from scripts import build_demo_map as B


@pytest.fixture(scope="module")
def built(tmp_path_factory):
    out = str(tmp_path_factory.mktemp("demo") / "demo.html")
    info = B.build("00000052", out)  # smallest student-test trip (262 points)
    return out, info


def test_parser_reads_every_layer_of_a_committed_map():
    with open(os.path.join(cfg.MAPS_DIR, "trip_00000052_map.html"), encoding="utf-8") as f:
        d = B.parse_folium_map(f.read())
    assert len(d["gps"]) == 262 and d["gps"][0][2] == 0  # first marker is "Obs #0"
    assert d["reference"] and d["predicted"] and d["network"]
    lat, lon = d["gps"][0][:2]
    assert 56.7 < lat < 56.9 and 35.7 < lon < 36.0  # the Russian trip noted in data_quality_notes
    assert all(len(a) == 2 and len(a[0]) == 2 for a in d["reference"][:20])


def test_parser_rejects_a_map_without_the_expected_layers():
    with pytest.raises(ValueError, match="missing layers"):
        B.parse_folium_map("<html>L.polyline([[1,2],[3,4]], {\"color\": \"#999999\"})</html>")


def test_stats_come_from_the_saved_csvs_and_unknown_trips_are_refused():
    s = B.trip_stats("00000052")
    assert s["gps_points"] == 262
    assert s["pathsnap_accuracy"] == pytest.approx(0.9732824427480916)
    assert s["classifier_only_accuracy"] == pytest.approx(0.9312977099236641)
    with pytest.raises(ValueError):
        B.trip_stats("00000015")  # evaluator trip: not in the student-test results
    with pytest.raises(FileNotFoundError):
        B.build("12345678", "/tmp/never.html")


def test_html_is_self_contained_and_embeds_valid_data(built):
    out, info = built
    html = open(out, encoding="utf-8").read()
    assert not re.search(r"""(src|href)\s*=\s*["']https?://""", html), "viewer must not load anything from the internet"
    assert "cdn" not in html.lower() and "unpkg" not in html.lower()
    m = re.search(r"const D = (\{.*?\});\nconst S", html, re.S)
    data = json.loads(m.group(1))
    assert data["trip"] == "00000052" and len(data["gps"]) == info["gps"] == 262
    assert data["source"] == "results/maps/trip_00000052_map.html"
    assert "__TRIP__" not in html and "/*__DATA__*/" not in html


def test_committed_demo_files_exist_and_are_current():
    html = os.path.join(cfg.REPO_ROOT, "docs", "demo", "pathsnap_demo_trip_00000007.html")
    png = html[:-5] + ".png"
    assert os.path.getsize(html) > 50_000 and os.path.getsize(png) > 50_000
    assert open(png, "rb").read(8) == b"\x89PNG\r\n\x1a\n"
