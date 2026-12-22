"""Bake traffic-light points and in-road tram track lines for Leipzig from OpenStreetMap.

Leipzig maps tram tracks and roads as separate lines without tags linking them, so a track counts
as "in the road" when it lies within IN_ROAD_M of a road centre line.

Run:  python3 -I tools/bake_roads.py
Writes data/leipzig-roads.json (data © OpenStreetMap contributors, ODbL).
"""
import datetime
import json
import math
import os
import sys
import time
import urllib.error
import urllib.parse
import urllib.request

BBOX = (51.23, 12.20, 51.45, 12.55)  # south, west, north, east
URL = 'https://overpass-api.de/api/interpreter'
ROADS = 'primary|secondary|tertiary|unclassified|residential|living_street|primary_link|secondary_link|tertiary_link'
QUERY = f"""[out:json][timeout:120];
node["highway"="traffic_signals"]({BBOX[0]},{BBOX[1]},{BBOX[2]},{BBOX[3]})->.s;
way["railway"="tram"]["service"!="yard"]({BBOX[0]},{BBOX[1]},{BBOX[2]},{BBOX[3]})->.t;
way(around.t:15)["highway"~"^({ROADS})$"]->.r;
(.s;.t;.r;);
out geom;"""
IN_ROAD_M = 3.5    # track this close to a road centre line runs in the road (median tracks are further out)
MIN_RUN_M = 30     # ignore shorter in-road bits (crossings)
OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'data', 'leipzig-roads.json')


K_LAT = 111320.0


def xy(p, lat0):
    return (p[1] * K_LAT * math.cos(math.radians(lat0)), p[0] * K_LAT)


def seg_dist(p, a, b):
    ax, ay = a; bx, by = b; px, py = p
    dx, dy = bx - ax, by - ay
    L = dx * dx + dy * dy
    t = 0 if L == 0 else max(0, min(1, ((px - ax) * dx + (py - ay) * dy) / L))
    return math.hypot(px - ax - t * dx, py - ay - t * dy)


def in_road_runs(tracks, roads):
    """Pieces of tram track (sampled every 10 m) within IN_ROAD_M of a road centre line, as polylines."""
    lat0 = 51.34
    cell = 0.0005
    grid = {}
    for r in roads:
        for a, b in zip(r, r[1:]):
            seg = (xy(a, lat0), xy(b, lat0))
            # every cell the edge's bounding box covers, so long edges are found along their whole length
            for i in range(int(min(a[0], b[0]) / cell), int(max(a[0], b[0]) / cell) + 1):
                for j in range(int(min(a[1], b[1]) / cell), int(max(a[1], b[1]) / cell) + 1):
                    grid.setdefault((i, j), []).append(seg)

    def near_road(p):
        q = xy(p, lat0); i, j = int(p[0] / cell), int(p[1] / cell)
        for di in (-1, 0, 1):
            for dj in (-1, 0, 1):
                for a, b in grid.get((i + di, j + dj), ()):
                    if seg_dist(q, a, b) <= IN_ROAD_M:
                        return True
        return False

    runs = []
    for t in tracks:
        pts = []
        for a, b in zip(t, t[1:]):
            A, B = xy(a, lat0), xy(b, lat0)
            n = max(1, int(math.hypot(B[0] - A[0], B[1] - A[1]) // 10))
            pts += [(a[0] + (b[0] - a[0]) * k / n, a[1] + (b[1] - a[1]) * k / n) for k in range(n)]
        pts.append(t[-1])
        run = []
        for p in pts + [None]:
            if p is not None and near_road(p):
                run.append(p); continue
            if len(run) >= 2 and math.hypot(*[u - v for u, v in zip(xy(run[0], lat0), xy(run[-1], lat0))]) >= MIN_RUN_M:
                runs.append([[round(x, 5), round(y, 5)] for x, y in run])
            run = []
    return runs


def fetch():
    body = urllib.parse.urlencode({'data': QUERY}).encode()
    for wait in (0, 5, 10, 20, 40, 80):
        time.sleep(wait)
        req = urllib.request.Request(URL, data=body, headers={'User-Agent': 'leipzig-live-transit-bake/1.0'})
        try:
            with urllib.request.urlopen(req, timeout=120) as r:
                return json.load(r)
        except urllib.error.HTTPError as e:
            if e.code not in (429, 502, 503, 504):
                raise
            print(f'Overpass busy ({e.code}), retrying…', file=sys.stderr)
        except (urllib.error.URLError, TimeoutError) as e:
            print(f'Overpass unreachable ({e}), retrying…', file=sys.stderr)
    sys.exit('Overpass did not answer; try again later.')


def inside(lat, lon):
    return BBOX[0] <= lat <= BBOX[2] and BBOX[1] <= lon <= BBOX[3]


def main():
    data = fetch()
    signals, tracks, roads = [], [], []
    for el in data['elements']:
        if el['type'] == 'node':
            signals.append([round(el['lat'], 5), round(el['lon'], 5)])
        elif el['type'] == 'way' and el.get('geometry'):
            line = [(p['lat'], p['lon']) for p in el['geometry']]
            (tracks if el['tags'].get('railway') == 'tram' else roads).append(line)
    embedded = in_road_runs(tracks, roads)
    assert len(signals) > 200, f'only {len(signals)} traffic lights'
    assert len(embedded) > 50, f'only {len(embedded)} in-road tram sections'
    assert all(inside(*p) for p in signals), 'signal outside bbox'
    assert all(inside(*p) for line in embedded for p in line), 'track point outside bbox'
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    with open(OUT, 'w') as f:
        json.dump({'signals': signals, 'embedded': embedded,
                   'source': 'OpenStreetMap contributors, ODbL',
                   'baked': datetime.date.today().isoformat()}, f, separators=(',', ':'))
    print(f'{len(signals)} traffic lights, {len(embedded)} in-road tram sections, '
          f'{os.path.getsize(OUT) // 1024} KB -> {OUT}')


if __name__ == '__main__':
    main()
