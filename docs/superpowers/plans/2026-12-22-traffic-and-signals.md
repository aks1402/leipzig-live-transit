# Live traffic and traffic lights Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Estimate tram and bus positions and times better when the feed has no fresh report, using TomTom live traffic and OpenStreetMap traffic-light locations.

**Architecture:** Pure timing maths lives in a new `traffic.js` (no DOM, no map), tested with JavaScriptCore via `osascript`. `app.js` loads TomTom flow tiles as a MapLibre vector source, reads them with `querySourceFeatures`, and feeds them plus a baked `data/leipzig-roads.json` into `traffic.js`.

**Tech Stack:** Plain JS, MapLibre GL 4.7.1, TomTom Traffic Flow vector tiles v4, OpenStreetMap via Overpass (bake time only), Python 3 (bake script), `osascript -l JavaScript` (tests; no Node on this Mac).

**Spec:** `docs/superpowers/specs/2026-12-22-traffic-and-signals-design.md`

## Global Constraints

- Tile URL: `https://api.tomtom.com/traffic/map/4/tile/flow/relative/{z}/{x}/{y}.pbf?key=KEY`, source-layer `Traffic flow`, property `traffic_level` (0–1), `road_closure`.
- Key stored only in localStorage (`llt.settings.tomtomKey`); never in the repo. No key or switch off = today's behaviour exactly.
- Traffic source `maxzoom: 12` (higher zooms overzoom z12 tiles); refresh every 3 min, only while `document.visibilityState === 'visible'`.
- Traffic delay applies only when `traffic_level < 0.8`, to pieces within 15 m of a traffic line; trams only on embedded-track sections; capped at +3 min (180000 ms) per trip; never makes anything earlier.
- Never adjust departures whose reason is `PREDICTED`.
- Traffic-light dwell: bus 15000 ms, tram 6000 ms; total dwell ≤ 50 % of the segment duration; arrival time at the next stop unchanged.
- Labels: departures `≈ 6 min · +2 traffic`; popup line `+2 min for traffic`.

## Review Focus

- Key invalid / TomTom returns 403 → no adjustment, no crash, toast "Traffic key not accepted" once. (Task 3 test)
- Traffic tiles not yet loaded for the vehicle's area → zero extra, not NaN. (Task 2 `segmentExtra` with empty index)
- `traffic_level` of 0 or a closed road → clamp level to 0.2 so extra stays finite; cap still holds. (Task 2)
- Segment with zero length or dep == arr → no division by zero in signal schedule. (Task 2)
- Many signals on a short segment → dwell capped at 50 %, vehicle still arrives on time. (Task 2)

---

### Task 1: Bake traffic lights and in-road tram tracks

**Files:**
- Create: `tools/bake_roads.py`, `data/leipzig-roads.json`
- Test: run of the script itself (prints counts and validates)

**Interfaces:**
- Produces: `data/leipzig-roads.json` = `{ "signals": [[lat, lon], ...], "embedded": [[[lat, lon], ...], ...], "source": "OpenStreetMap contributors, ODbL", "baked": "YYYY-MM-DD" }`, coordinates rounded to 5 decimals.

- [ ] **Step 1:** Write `tools/bake_roads.py` (run with `python3 -I`): one Overpass query over bbox `51.23,12.20,51.45,12.55` for `node[highway=traffic_signals]`, `way[highway][embedded_rails~"tram"]` and `way[railway=tram][embedded=yes]` (`out geom`); retry with backoff 5/10/20/40 s on 429/5xx; send `User-Agent: leipzig-live-transit-bake/1.0`.
- [ ] **Step 2:** Script asserts `len(signals) > 200`, `len(embedded) > 50`, every point inside the bbox, then writes the file. Run: `python3 -I tools/bake_roads.py` → prints counts, exit 0.
- [ ] **Step 3:** Commit `tools/bake_roads.py data/leipzig-roads.json`.

### Task 2: Timing maths in `traffic.js`

**Files:**
- Create: `traffic.js`, `tests/traffic.test.js`, `tests/run.sh`
- Modify: `index.html` (add `<script src="traffic.js"></script>` before `app.js`)

**Interfaces:**
- Produces (globals on `window.Traffic`):
  - `buildIndex(lines: Array<{coords: [lat,lon][], level: number}>) -> Index` (grid ~0.002°)
  - `levelNear(index, lat, lon, maxM = 15) -> number | null` (min level of lines within maxM; level clamped to ≥ 0.2)
  - `buildEmbedded(polylines) -> Index` and `onEmbedded(index, lat, lon, maxM = 15) -> boolean`
  - `segmentExtra(pts, cum, durMs, { traffic, embedded, isTram }) -> ms` — 50 m pieces; piece time = durMs × len/total; if level < 0.8 (and embedded when isTram) add pieceTime × (1/level − 1)
  - `signalsOnPath(pts, cum, signals, maxM = 20) -> number[]` (distances along path, sorted, deduped within 30 m)
  - `distAt(total, durMs, stopsAtM: number[], dwellMs, elapsedMs) -> metres` (pauses at each light, total dwell ≤ 0.5 × durMs, reaches `total` exactly at `durMs`)
  - `CAP_MS = 180000`
- `tests/run.sh`: concatenates `traffic.js` + test file and runs `osascript -l JavaScript`; tests use a tiny `eq(name, got, want, tol)` helper and print `PASS n / FAIL n`.

- [ ] **Step 1: Write failing tests** in `tests/traffic.test.js`:
  - `segmentExtra` straight 1000 m path, 120000 ms, one line along it at level 0.5 → 120000 ± 3000; at level 0.9 → 0; empty index → 0; level 0 → finite (clamped 0.2 → 480000 ± 10000).
  - tram, line at 0.5 but path not embedded → 0; embedded → 120000 ± 3000.
  - `signalsOnPath` with lights 5 m and 200 m off a straight path → only the first.
  - `distAt(1000, 60000, [500], 6000, t)`: t=0 → 0; t=60000 → 1000; position is 500 during the pause; monotonic.
  - `distAt` with 40 lights, dwell 15000, dur 60000 → still 1000 at 60000 (dwell capped).
  - `distAt(0, 0, [], 6000, 10)` → 0 (no NaN).
- [ ] **Step 2:** `sh tests/run.sh` → FAIL (Traffic undefined).
- [ ] **Step 3:** Implement `traffic.js` with the signatures above (equirectangular metres, as `app.js` already uses).
- [ ] **Step 4:** `sh tests/run.sh` → all PASS.
- [ ] **Step 5:** Commit `traffic.js tests/ index.html`.

### Task 3: TomTom key setting, traffic source and map layer

**Files:**
- Modify: `app.js` (settings defaults, `openSettings`, `openMapOptions`, `onStyle`), `style.css` (key field)

**Interfaces:**
- Consumes: nothing from Task 2.
- Produces: `settings.tomtomKey: string`, `settings.traffic: boolean` (use for timing), `settings.trafficLayer: boolean` (draw); `trafficLines() -> Array<{coords, level}>` reading `map.querySourceFeatures('traffic', { sourceLayer: 'Traffic flow' })`; `trafficOn() -> boolean`.

- [ ] **Step 1:** Settings modal: "Live traffic" group with a password-type key field, "Use live traffic for times" switch, link text "Free key from developer.tomtom.com". Map options: "Traffic" switch.
- [ ] **Step 2:** In `onStyle`, when a key is set add source `traffic` (`type: 'vector'`, tiles URL above, `maxzoom: 12`) and layer `traffic-line` (line colour by `traffic_level`: ≥0.8 transparent, 0.5–0.8 `#F59E0B`, <0.5 `#EF4444`; opacity 0 when `trafficLayer` is off, so tiles still load for timing).
- [ ] **Step 3:** Refresh: every 180000 ms while visible, `setTiles` with `&t=<minute stamp>`. On `map.on('error')` with a traffic tile 403, toast "Traffic key not accepted" once and set an in-memory `trafficBroken` flag so `trafficOn()` returns false.
- [ ] **Step 4: Verify in browser** with a deliberately wrong key: one toast, no console errors besides the failed tile request, vehicles unchanged.
- [ ] **Step 5:** Commit.

### Task 4: Use traffic and lights for vehicles and departures

**Files:**
- Modify: `app.js` (`loadVehicles`, `posAt`, `vehHtml`, `renderNear`, `renderNearVeh`)

**Interfaces:**
- Consumes: `Traffic.*` (Task 2), `trafficOn()`, `trafficLines()` (Task 3), `data/leipzig-roads.json` (Task 1, fetched once at start).
- Produces: per trip `tr.extra: number[]` (cumulative ms after each segment, capped) and per segment `seg.lights: number[]`.

- [ ] **Step 1:** After each `loadVehicles` (and each traffic refresh), rebuild the traffic index and compute `seg.lights` (once per segment) and `tr.extra`.
- [ ] **Step 2:** `posAt`: shift segment k's times by `extra[k-1]` (dep) and `extra[k]` (arr); within the moving part use `Traffic.distAt` with the mode's dwell instead of linear interpolation.
- [ ] **Step 3:** Popup adds `+N min for traffic` when `round(extra/60000) ≥ 1`; nearby list uses shifted arrival. Departures: for a row whose `tripId` is in `trips` and `est(s)`, add the trip's last `extra` and append ` · +N traffic` to the countdown.
- [ ] **Step 4: Verify in browser** without a key (behaviour identical to before: same departure text as current site) and with a fake traffic index injected via a debug hook `window.__lltTest = { setTraffic(lines) }` only when `location.hostname === '127.0.0.1'`: a bus on a 0.5-level road shows `+N traffic`; a tram off embedded track doesn't.
- [ ] **Step 5:** `sh tests/run.sh` still passes; commit.

### Task 5: Real-key check and hand-off

- [ ] **Step 1:** With the owner's key pasted in Settings, load the app; check traffic tiles load (200), the Traffic map layer shows colours, and at least one bus gets a `+N traffic` label in a congested area, or none if the city is free-flowing (state which).
- [ ] **Step 2:** Count tile requests over 10 minutes with the app open (expect ≤ ~40).
- [ ] **Step 3:** Commit any fixes; owner pushes with GitHub Desktop.
