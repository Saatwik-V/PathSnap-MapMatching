"""Optional browser check (not part of `npm run test`): drives the built page in a real Chrome.

    cd web && npm run build && npx vite preview --port 4173 &
    python tests/browser_check.py http://127.0.0.1:4173 [screenshot-dir]

Needs python `playwright` and a system Chrome (it does not download a browser; set CHROME_PATH if it is not at
/usr/bin/google-chrome). It checks that
  * the largest trip (00000076, about 220 KB) decodes quickly and replays smoothly (paint cost per frame
    and animation frame rate while the drive replay runs at 4x with the snap lines on),
  * the replay readouts move, the keyboard shortcuts work and Tab reaches the controls,
  * the front page moves through its six sections (buttons, tabs, browser Back, sideways scroll, swipe),
  * the dark theme can be switched on and is remembered,
  * no request goes anywhere but this origin and the OpenStreetMap tile hosts, and nothing throws.
Basemap tiles are answered locally, so it also runs without internet access.
"""
import json
import os
import struct
import sys
import zlib
from pathlib import Path

from playwright.sync_api import sync_playwright

base = sys.argv[1].rstrip("/") if len(sys.argv) > 1 else "http://127.0.0.1:4173"
shots = Path(sys.argv[2]) if len(sys.argv) > 2 else None
if shots:
    shots.mkdir(parents=True, exist_ok=True)


def png(rgb: tuple[int, int, int], size: int = 256) -> bytes:
    """A flat-colour PNG, built with the standard library only."""
    row = b"\x00" + bytes(rgb) * size
    raw = zlib.compress(row * size)

    def chunk(kind: bytes, data: bytes) -> bytes:
        body = kind + data
        return struct.pack(">I", len(data)) + body + struct.pack(">I", zlib.crc32(body))

    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", size, size, 8, 2, 0, 0, 0)) + chunk(b"IDAT", raw) + chunk(b"IEND", b"")


TILE = png((242, 239, 233))

failures = []
hosts = set()


def check(ok, message):
    print(("ok   " if ok else "FAIL ") + message)
    if not ok:
        failures.append(message)


with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=os.environ.get("CHROME_PATH", "/usr/bin/google-chrome"), args=["--no-sandbox"])
    ctx = browser.new_context(viewport={"width": 1440, "height": 900}, color_scheme="light", reduced_motion="no-preference")
    page = ctx.new_page()
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.on("request", lambda r: hosts.add(r.url.split("/")[2]))
    page.route("**/*.tile.openstreetmap.org/**", lambda r: r.fulfill(status=200, content_type="image/png", body=TILE))

    page.goto(base + "/#/replay/00000076", wait_until="load")
    page.wait_for_selector("text=Trip 76 on the map", timeout=15000)
    page.wait_for_timeout(800)
    decode = page.evaluate("() => performance.getEntriesByName('pathsnap:decode').map(e => e.duration)")
    check(bool(decode) and max(decode) < 150, f"decode of the largest trip under 150 ms ({max(decode or [0]):.1f} ms)")

    # Whole-route redraw while panning with the keyboard.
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

    # Replay at 4x from the start: count animation frames and the painter's own timing.
    page.keyboard.press("Home")
    page.click("label:has-text('4×')")
    page.evaluate(
        """() => { window.__frames = 0; window.__gap = 0; let last = performance.now();
          const tick = (now) => { window.__frames++; window.__gap = Math.max(window.__gap, now - last); last = now; window.__raf = requestAnimationFrame(tick); };
          window.__raf = requestAnimationFrame(tick); window.__perf0 = JSON.parse(JSON.stringify(window.__pathsnapPerf || {frames: 0, totalMs: 0, maxMs: 0})); window.__t0 = performance.now(); }"""
    )
    page.click("button.play")
    page.wait_for_timeout(4000)
    r = page.evaluate(
        """() => { cancelAnimationFrame(window.__raf); const p = window.__pathsnapPerf; const s = (performance.now() - window.__t0) / 1000;
          return {fps: window.__frames / s, gap: window.__gap, frames: p.frames - window.__perf0.frames, mean: (p.totalMs - window.__perf0.totalMs) / Math.max(1, p.frames - window.__perf0.frames), max: p.maxMs}; }"""
    )
    print(json.dumps(r))
    check(r["fps"] >= 30, f"animation runs at 30 frames a second or better ({r['fps']:.0f})")
    check(r["mean"] < 8, f"mean paint under 8 ms on the largest trip ({r['mean']:.2f} ms)")
    shown = page.locator("dl.score-live").inner_text()
    check("Driven" in shown and "Fixes" in shown, "the replay readouts are on screen")
    live = page.locator("p.sr-only[role=status]").first.inner_text()
    check(live.startswith("Fix ") or live.startswith("Playing") or "fix" in live.lower(), f"the live region speaks ({live[:40]})")

    page.keyboard.press("Space")  # pause
    label = page.get_attribute("button.play", "aria-label")
    check(label in ("Play", "Replay from the start"), f"Space pauses ({label})")
    before = page.locator("dl.score-live").inner_text()
    page.keyboard.press("ArrowRight")
    check(page.locator("dl.score-live").inner_text() != before, "the arrow key steps one fix")

    # Keyboard reach.
    page.focus("body")
    reached = set()
    for _ in range(90):
        page.keyboard.press("Tab")
        reached.add(page.evaluate("document.activeElement && (document.activeElement.getAttribute('aria-label') || document.activeElement.textContent || document.activeElement.tagName).trim().slice(0, 40)"))
    check(any("Replay position" in (x or "") for x in reached), "Tab reaches the replay scrubber")
    check(page.locator("button.story-start, button.guide-btn").count() == 0, "the map has no film or guide button")

    # Theme.
    page.click(".theme-btn")
    theme = page.evaluate("document.documentElement.dataset.theme")
    check(theme == "dark", f"the theme button switches to the night chart ({theme})")
    page.reload(wait_until="load")
    page.wait_for_selector("text=Trip 76 on the map", timeout=15000)
    check(page.evaluate("document.documentElement.dataset.theme") == "dark", "the choice is remembered after a reload")

    # The front page shows one section at a time and moves with the buttons, the tabs, Back and sideways input.
    page.goto(base + "/#/", wait_until="load")
    page.wait_for_selector(".scene-canvas[data-beat=gps]", timeout=15000)
    check(page.evaluate("location.hash") == "#/story/dots", "the bare address opens the first section")
    page.click("text=Next: Nearby roads")
    page.wait_for_selector(".scene-canvas[data-beat=candidates]", timeout=5000)
    page.click("a.st-tab:has-text('The whole trip')")
    page.wait_for_selector(".scene-canvas[data-beat=hmm]", timeout=5000)
    page.go_back()
    page.wait_for_selector(".scene-canvas[data-beat=candidates]", timeout=5000)
    check(True, "buttons, tabs and the browser's Back move between sections")
    page.mouse.move(300, 400)
    page.mouse.wheel(120, 0)
    page.wait_for_selector(".scene-canvas[data-beat=classifier]", timeout=5000)
    page.wait_for_timeout(900)
    page.mouse.wheel(-120, 0)
    page.wait_for_selector(".scene-canvas[data-beat=candidates]", timeout=5000)
    check(True, "a sideways touchpad scroll goes on and back")
    if shots:
        page.screenshot(path=str(shots / "story-section.png"))

    # Pages.
    for name, text in (("compare", "Pipeline stages"), ("method", "The pipeline"), ("how", "How PathSnap works"), ("system", "Is it running?")):
        page.goto(base + f"/#/{name}", wait_until="load")
        page.wait_for_selector(f"text={text}", timeout=10000)
    page.wait_for_selector("a.status-dot.is-live", timeout=10000)
    check(True, "the header status dot turns live once /api/health answers")
    if shots:
        page.goto(base + "/#/replay/00000076", wait_until="load")
        page.wait_for_selector("text=Trip 76 on the map", timeout=15000)
        page.wait_for_timeout(600)
        page.screenshot(path=str(shots / "desktop-largest-trip.png"))

    check(not errors, f"no uncaught errors {errors}")
    external = sorted(h for h in hosts if not h.startswith("127.0.0.1") and not h.startswith("localhost"))
    check(all(h.endswith(".tile.openstreetmap.org") for h in external), f"only OpenStreetMap tiles leave this origin: {external}")
    browser.close()

sys.exit(1 if failures else 0)
