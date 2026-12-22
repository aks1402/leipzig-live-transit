"""Bake traffic-light points and in-road tram track lines (Leipzig tags these as tram ways that
are also roads, or have a paved surface) for Leipzig from OpenStreetMap.

Run:  python3 -I tools/bake_roads.py
Writes data/leipzig-roads.json (data © OpenStreetMap contributors, ODbL).
"""
import datetime
import json
import os
import sys
import time
import urllib.error
import urllib.parse
import urllib.request

BBOX = (51.23, 12.20, 51.45, 12.55)  # south, west, north, east
URL = 'https://overpass-api.de/api/interpreter'
QUERY = f"""[out:json][timeout:90];
(
  node["highway"="traffic_signals"]({BBOX[0]},{BBOX[1]},{BBOX[2]},{BBOX[3]});
  way["highway"]["embedded_rails"~"tram"]({BBOX[0]},{BBOX[1]},{BBOX[2]},{BBOX[3]});
  way["railway"="tram"]["service"!="yard"]["highway"]({BBOX[0]},{BBOX[1]},{BBOX[2]},{BBOX[3]});
  way["railway"="tram"]["service"!="yard"]["surface"~"^(asphalt|sett|paving_stones|concrete|unhewn_cobblestone|cobblestone)$"]({BBOX[0]},{BBOX[1]},{BBOX[2]},{BBOX[3]});
);
out geom;"""
OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'data', 'leipzig-roads.json')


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
    signals, embedded = [], []
    for el in data['elements']:
        if el['type'] == 'node':
            signals.append([round(el['lat'], 5), round(el['lon'], 5)])
        elif el['type'] == 'way' and el.get('geometry'):
            embedded.append([[round(p['lat'], 5), round(p['lon'], 5)] for p in el['geometry']])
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
