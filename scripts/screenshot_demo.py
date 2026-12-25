"""Renders the demo viewer to a PNG with headless Chromium (Playwright). Used by `make demo-screenshot`.

    python scripts/screenshot_demo.py --html docs/demo/pathsnap_demo_trip_00000007.html --out docs/demo/pathsnap_demo_trip_00000007.png

Requires `pip install playwright && playwright install chromium` (listed in requirements-dev.txt). Fails if the page
logs a JavaScript error or tries to load anything from the network (the viewer must be self-contained).
"""

from __future__ import annotations

import argparse
import os
import sys


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--html", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--width", type=int, default=1440)
    ap.add_argument("--height", type=int, default=900)
    ap.add_argument("--hash", default="", help="URL fragment, e.g. mistake (zooms to the largest cluster of wrong arcs)")
    a = ap.parse_args()

    from playwright.sync_api import sync_playwright

    errors: list[str] = []
    external: list[str] = []
    with sync_playwright() as p:
        browser = p.chromium.launch()
        page = browser.new_page(viewport={"width": a.width, "height": a.height}, device_scale_factor=2)
        page.on("pageerror", lambda e: errors.append(str(e)))
        page.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)
        page.on("request", lambda r: external.append(r.url) if not r.url.startswith(("file:", "data:", "blob:")) else None)
        page.goto("file://" + os.path.abspath(a.html) + (("#" + a.hash) if a.hash else ""))
        page.wait_for_selector("#cards .card")
        page.wait_for_timeout(300)
        os.makedirs(os.path.dirname(os.path.abspath(a.out)), exist_ok=True)
        page.screenshot(path=a.out)
        browser.close()
    if errors or external:
        print("JS errors:", errors, "external requests:", external)
        return 1
    print(f"Wrote {a.out} (no JS errors, no external requests)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
