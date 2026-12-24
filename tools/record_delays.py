"""Learn how much later Leipzig's trams and buses really are than the live feed says at the time.

The feed only hears about new delays every few minutes. So each round notes the arrivals forecast
for right now, and the next round (12 minutes later) looks up what the feed says about them by then.

Run:  python3 -I tools/record_delays.py OUT_DIR   (takes about 50 minutes; run hourly by GitHub Actions)
Keeps OUT_DIR/stats.json (arrivals counted by minutes late) and writes OUT_DIR/model.json (what the app reads).
"""
import datetime
import json
import os
import sys
import time
import urllib.parse
import urllib.request
from zoneinfo import ZoneInfo

API = 'https://api.transitous.org/api/v1/map/trips'
BOUNDS = ('51.26,12.20', '51.44,12.56')  # same as CITY_BOUNDS in app.js
ROUNDS, GAP_S = 5, 720
LEARN_DAYS = 7      # predictions stay off until this many days are recorded
KEEP = 0.97         # weight kept per day, so roadworks and timetable changes fade out
MIN_LINE_N = 30     # samples a line needs before it gets a prediction
PRIOR_N = 10        # a stretch with this many samples counts half its own record, half its line's
SHARE = 0.75        # aim late: this share of vehicles should arrive no later than shown
MAX_LAG_S = 180
BERLIN = ZoneInfo('Europe/Berlin')


def ts(s):
    return datetime.datetime.fromisoformat(s.replace('Z', '+00:00')).timestamp()


def bucket(t):
    """Time of day in Leipzig. Must match lagBucket in traffic.js."""
    # shortcut: public holidays count as weekdays, add a holiday list if those days look wrong
    d = datetime.datetime.fromtimestamp(t, BERLIN)
    if d.weekday() >= 5:
        return 'we'
    return 'am' if 6 <= d.hour < 9 else 'pm' if 15 <= d.hour < 19 else 'day'


def fetch(now):
    iso = lambda t: datetime.datetime.fromtimestamp(t, datetime.timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ')
    q = urllib.parse.urlencode({'min': BOUNDS[0], 'max': BOUNDS[1], 'zoom': 14,
                                'startTime': iso(now - GAP_S - 180), 'endTime': iso(now + 180)})
    req = urllib.request.Request(API + '?' + q, headers={'User-Agent': 'delay-recorder/1.0'})
    with urllib.request.urlopen(req, timeout=60) as r:
        return json.load(r)


def arrivals(segments):
    """{(trip, from, to, scheduled): (line, arrival)} with live data, never earlier than the timetable (as in the app)."""
    out = {}
    for s in segments:
        if s.get('mode') not in ('TRAM', 'BUS') or not s.get('realTime'):
            continue
        for t in s.get('trips', []):
            if t.get('routeShortName'):
                key = (t['tripId'], s['from'].get('stopId'), s['to'].get('stopId'), s['scheduledArrival'])
                out[key] = (t['routeShortName'], max(ts(s['arrival']), ts(s['scheduledArrival'])))
    return out


def due_now(arr, now):
    return {k: v for k, v in arr.items() if now - 60 <= v[1] <= now + 120}


def learn(stats, forecast, later):
    """Add 'really arrived this much later than forecast' for every forecast that can be looked up."""
    n = 0
    for key, (line, t) in forecast.items():
        if key not in later:
            continue
        late = max(-1, min(3, round((later[key][1] - t) / 60)))   # earlier, 0, 1, 2, 3+ min later
        for k in (f'{line}|{bucket(t)}', f'{line}|{key[1]}>{key[2]}|{bucket(t)}'):
            stats['cells'].setdefault(k, [0] * 5)[late + 1] += 1
        n += 1
    return n


def new_day(stats, today):
    """Fade old samples once per recorded day."""
    if stats['day'] == today:
        return
    stats['day'] = today
    stats['days'] += 1
    stats['cells'] = {k: [round(n * KEEP, 2) for n in c] for k, c in stats['cells'].items() if sum(c) * KEEP >= 0.5}


def lateness(counts):
    """Seconds that cover SHARE of the counted arrivals. The feed gives whole minutes, so '1 min' means 30 to 90 s."""
    left = SHARE * sum(counts)
    for i, n in enumerate(counts):
        if n and left <= n:
            return max(0, min(MAX_LAG_S, round(60 * (i - 1.5 + left / n))))
        left -= n
    return MAX_LAG_S


def model(stats):
    """Seconds to add, per line and per stretch (only where the stretch differs from its line)."""
    lag = {}
    if stats['days'] > LEARN_DAYS:   # the day being recorded doesn't count yet
        cells = stats['cells']
        for k, c in cells.items():
            line, *mid, b = k.split('|')
            whole = cells.get(f'{line}|{b}', [0] * 5)
            ln = sum(whole)
            if ln < MIN_LINE_N:
                continue
            usual = lateness(whole)
            v = lateness([a + PRIOR_N * w / ln for a, w in zip(c, whole)]) if mid else usual
            if not mid or abs(v - usual) >= 10:
                lag[k] = v
    return {'days': stats['days'], 'lag': lag}


def main(out_dir):
    path = os.path.join(out_dir, 'stats.json')
    stats = {'day': '', 'days': 0, 'cells': {}}
    if os.path.exists(path):
        with open(path) as f:
            stats = json.load(f)
    forecast, ok = {}, 0
    for i in range(ROUNDS):
        if i:
            time.sleep(GAP_S)
        now = time.time()
        try:
            arr = arrivals(fetch(now))
        except (OSError, ValueError) as e:   # feed down or cut off: skip this round
            print('round', i, 'failed:', e); forecast = {}
            continue
        ok += 1
        new_day(stats, datetime.datetime.fromtimestamp(now, BERLIN).date().isoformat())
        n = learn(stats, forecast, arr)
        forecast = due_now(arr, now)
        print(f'round {i}: learned from {n} arrivals, noted {len(forecast)} new ones', flush=True)
    if not ok:
        sys.exit('The live feed did not answer in any round.')
    for name, data in (('stats.json', stats), ('model.json', model(stats))):
        with open(os.path.join(out_dir, name), 'w') as f:
            json.dump(data, f, separators=(',', ':'), sort_keys=True)


if __name__ == '__main__':
    main(sys.argv[1])
