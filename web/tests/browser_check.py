"""Optional browser check (not part of `npm run test`): drives the built page in a real Chrome.

    cd web && npm run build && npx vite preview --port 4173 &
    python tests/browser_check.py http://127.0.0.1:4173 [screenshot-dir]

Needs python `playwright` and a system Chrome (it does not download a browser). It checks that
  * the largest trip (00000076, about 220 KB) decodes and draws quickly,
  * no request goes anywhere but this origin and the OpenStreetMap tile hosts,
  * nothing throws, and the keyboard can reach the controls.
Basemap tiles are answered locally, so it also runs without internet access.
"""
import json
import sys
from pathlib import Path

from playwright.sync_api import sync_playwright

base = sys.argv[1].rstrip("/") if len(sys.argv) > 1 else "http://127.0.0.1:4173"
shots = Path(sys.argv[2]) if len(sys.argv) > 2 else None
if shots:
    shots.mkdir(parents=True, exist_ok=True)

# A 1x1 pale PNG standing in for OpenStreetMap tiles.
PIXEL = bytes.fromhex(
    "89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8efef1f0006"
    "0402ff2a3a1f1d0000000049454e44ae426082"
)

failures = []
hosts = set()


def check(ok, message):
    print(("ok   " if ok else "FAIL ") + message)
    if not ok:
        failures.append(message)


with sync_playwright() as p:
    browser = p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
    page = browser.new_page(viewport={"width": 1440, "height": 900})
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.on("request", lambda r: hosts.add(r.url.split("/")[2]))
    page.route("**/*.tile.openstreetmap.org/**", lambda r: r.fulfill(status=200, content_type="image/png", body=PIXEL))

    page.goto(base + "/#trip=00000076", wait_until="load")
    page.wait_for_selector("h2#trip-h:has-text('00000076')", timeout=10000)
    page.wait_for_timeout(500)
    m = page.evaluate(
        """() => ({
          decode: performance.getEntriesByName('pathsnap:decode').map(e => e.duration),
          draw: performance.getEntriesByName('pathsnap:draw').map(e => e.duration),
          fetch: performance.getEntriesByType('resource').filter(e => e.name.includes('/api/trips/00000076')).map(e => e.duration),
        })"""
    )
    print(json.dumps(m))
    check(bool(m["decode"]) and max(m["decode"]) < 100, f"decode of the largest trip under 100 ms ({max(m['decode']):.1f} ms)")
    check(bool(m["draw"]) and max(m["draw"]) < 100, f"first full draw under 100 ms ({max(m['draw']):.1f} ms)")

    # Redraw cost while panning and replaying.
    page.focus(".leaflet-container")
    t = page.evaluate(
        """async () => {
          const start = performance.now();
          const el = document.querySelector('.leaflet-container');
          for (let i = 0; i < 20; i++) {
            el.dispatchEvent(new KeyboardEvent('keydown', {keyCode: 39, key: 'ArrowRight', bubbles: true}));
            await new Promise(r => requestAnimationFrame(() => r()));
          }
          return (performance.now() - start) / 20;
        }"""
    )
    check(t < 50, f"pan step including redraw under 50 ms on average ({t:.1f} ms)")

    page.click("button.play")
    page.wait_for_timeout(1500)
    shown = page.inner_text("output.readout")
    check("of" in shown and not shown.startswith("677"), f"replay reveals points over time ({shown.splitlines()[0]})")
    page.click("button.play")  # pause

    # Keyboard: Tab reaches the selector and the scrubber.
    page.focus("body")
    reached = set()
    for _ in range(25):
        page.keyboard.press("Tab")
        reached.add(page.evaluate("document.activeElement && (document.activeElement.id || document.activeElement.getAttribute('aria-label') || document.activeElement.tagName)"))
    check("trip-select" in reached, "Tab reaches the trip selector")
    check(any(r and "Replay position" in r for r in reached), "Tab reaches the replay scrubber")

    if shots:
        page.screenshot(path=str(shots / "desktop-largest-trip.png"))

    check(not errors, f"no uncaught errors {errors}")
    external = sorted(h for h in hosts if not h.startswith("127.0.0.1") and not h.startswith("localhost"))
    check(all(h.endswith(".tile.openstreetmap.org") for h in external), f"only OpenStreetMap tiles leave this origin: {external}")
    browser.close()

sys.exit(1 if failures else 0)
