# Live traffic and traffic lights — design

Date: 2026-12-22 · Status: approved by the owner in chat

## Intent
The live feed (Transitous / DELFI) rarely gets direct reports from LVB vehicles; most times are
carried forward from an earlier report (shown with ≈). Trams and buses held up by traffic or lights
then appear ahead of reality. The owner saw this on both trams and buses (e.g. tram 1,
Hermann-Liebmann-Str. → Goerdelerring). Use live car traffic and traffic-light locations to estimate
better when there is no fresh report.

## Goals
- Push back ≈ times of buses, and of trams on sections where tracks run in the road, when the road
  ahead is slower than normal.
- Make movement between stops realistic: slow down / pause at traffic lights.
- Show why a time was adjusted ("≈ 6 min · +2 traffic"); optional map layer showing congestion.

## Non-goals / anti-goals
- Never adjust times that come from a direct live report (PREDICTED), and never make anything earlier.
- Traffic lights must not change arrival times at stops (the timetable already includes normal waits;
  adding them again would double-count and make vehicles late).
- No API key in the public repository. No server of our own.

## Constraints
- TomTom Traffic Flow vector tiles, free tier 200K tiles/month, no credit card, CORS `*`.
  URL: `https://api.tomtom.com/traffic/map/4/tile/flow/relative/{z}/{x}/{y}.pbf?key=KEY`,
  layer `Traffic flow`, property `traffic_level` = current/free-flow speed (0–1), `road_type`,
  `road_closure`. TomTom docs don't say whether keys can be domain-restricted or whether personal
  non-commercial use is explicitly covered.
- Budget: ~9 tiles at zoom 12 over central Leipzig, refreshed every 3 min only while the app is open
  and visible (~180 tiles/hour).

## Approach
Considered: (A) TomTom vector flow tiles fetched for the city and matched to vehicle paths;
(B) TomTom Flow Segment Data per vehicle (20K/month, one request per point — far too many calls for
dozens of vehicles); (C) no live traffic, only a fixed "rush-hour" offset (no real data).
Chosen: A, because one small set of tiles covers every vehicle and doubles as the map layer.

## Design
1. **Key**: Settings → "Live traffic" field + switch. Stored in localStorage only. Off/no key = no
   traffic delay anywhere (times exactly as today); traffic-light pauses (item 4) still apply, since
   they never change arrival times and need no key.
2. **Static data** (baked once from OpenStreetMap via Overpass, committed as `data/leipzig-roads.json`):
   traffic-signal points near tram/bus routes, and polylines of road sections with embedded tram
   tracks (`embedded_rails=tram` on highways, or tram ways with `embedded=yes`).
3. **Traffic delay** (per vehicle segment, only when the feed time is estimated ≈ / not PREDICTED-backed):
   sample the remaining path of the trip in the 2-min vehicle window and the trip's next stops;
   for each ~50 m piece that matches a traffic line within ~15 m running the same way (one-direction
   lines must point the way the vehicle travels; whole-road lines count both ways; cross streets never)
   — for trams only if the piece also lies on an embedded-track section — extra time = piece's
   scheduled time × (0.7/level − 1) when level < 0.7. 0.7 is ordinary daytime city speed relative to
   an empty road (measured with the real key: median 0.68–0.72 on every road type, 22 Dec 10:00); the
   timetable already allows for it. Sum, cap at +3 min per trip, round to whole minutes for display.
   Apply to the vehicle position (shift along its path), departures list for vehicles in view, and the
   popup. Label: "+N traffic".
4. **Traffic lights**: within a segment, distribute a short dwell (bus ~15 s, tram ~6 s) at each light on
   the path, and cruise proportionally faster elsewhere so the arrival time is unchanged.
5. **Map option**: "Traffic" switch in Map options draws the flow tiles (green/orange/red by level).

## Left to the builder
Exact thresholds (0.8, 15 m, dwell times), sampling step, and how departures for vehicles not in
view are handled (no adjustment — only vehicles whose path we have).
