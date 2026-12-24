// Timing maths for live traffic and traffic lights. Pure functions: no DOM, no map.
// Points are [lat, lon]; distances in metres; times in milliseconds.
(function (root) {
  const K = 111320, CELL = 0.002;
  const CAP_MS = 180000;           // never add more than 3 min of traffic delay per trip
  // TomTom levels are current speed ÷ empty-road speed. Ordinary daytime city traffic runs at about
  // 0.7 (measured on Leipzig's main roads, 22 Dec 2026, 10:00) and the timetable already allows for it,
  // so only traffic slower than that adds time.
  const BASELINE = 0.7;
  const MIN_LEVEL = 0.2;           // closed or standing roads: treat as one fifth of normal speed
  const PIECE_M = 50;

  const kx = lat => K * Math.cos(lat * Math.PI / 180);
  const cellKey = (lat, lon) => Math.floor(lat / CELL) + ':' + Math.floor(lon / CELL);

  // squared distance helpers in a local metric frame around p
  function distToSeg(p, a, b) {
    const k = kx(p[0]);
    const ax = (a[1] - p[1]) * k, ay = (a[0] - p[0]) * K, bx = (b[1] - p[1]) * k, by = (b[0] - p[0]) * K;
    const dx = bx - ax, dy = by - ay, L = dx * dx + dy * dy;
    const t = L === 0 ? 0 : Math.max(0, Math.min(1, -(ax * dx + ay * dy) / L));
    return { d: Math.hypot(ax + t * dx, ay + t * dy), t };
  }

  // lines: [{ coords: [[lat, lon], ...], level: 0..1 }]
  function buildIndex(lines) {
    const grid = new Map();
    for (const ln of lines || []) {
      const c = ln.coords || [];
      for (let i = 1; i < c.length; i++) {
        const a = c[i - 1], b = c[i];
        const la0 = Math.min(a[0], b[0]) - CELL / 2, la1 = Math.max(a[0], b[0]) + CELL / 2;
        const lo0 = Math.min(a[1], b[1]) - CELL / 2, lo1 = Math.max(a[1], b[1]) + CELL / 2;
        for (let la = Math.floor(la0 / CELL); la <= Math.floor(la1 / CELL); la++)
          for (let lo = Math.floor(lo0 / CELL); lo <= Math.floor(lo1 / CELL); lo++) {
            const key = la + ':' + lo;
            if (!grid.has(key)) grid.set(key, []);
            grid.get(key).push({ a, b, level: ln.level, oneSide: !!ln.oneSide });
          }
      }
    }
    return grid;
  }

  const bearingOf = (a, b) => Math.atan2((b[1] - a[1]) * kx(a[0]), (b[0] - a[0]) * K) * 180 / Math.PI;
  const angleDiff = (x, y) => { const d = Math.abs(x - y) % 360; return d > 180 ? 360 - d : d; };

  // Lowest traffic level of any line within maxM of the point, or null if none.
  // With a bearing (degrees), only lines along the direction of travel count: one-direction lines
  // (oneSide, drawn in their direction of travel) must point the same way; whole-road lines either way.
  function levelNear(index, lat, lon, maxM = 15, bearing = null) {
    const list = index && index.get(cellKey(lat, lon));
    if (!list) return null;
    let best = null;
    for (const s of list) {
      if (distToSeg([lat, lon], s.a, s.b).d > maxM) continue;
      if (bearing !== null) {
        const d = angleDiff(bearing, bearingOf(s.a, s.b));
        if (s.oneSide ? d > 60 : Math.min(d, 180 - d) > 60) continue;
      }
      const lv = Math.max(MIN_LEVEL, Number.isFinite(s.level) ? s.level : 1);
      if (best === null || lv < best) best = lv;
    }
    return best;
  }

  const buildEmbedded = polylines => buildIndex((polylines || []).map(coords => ({ coords, level: 1 })));
  const onEmbedded = (index, lat, lon, maxM = 15) => levelNear(index, lat, lon, maxM) !== null;

  function pointAlong(pts, cum, d) {
    let i = 1;
    while (i < cum.length - 1 && cum[i] < d) i++;
    const seg = cum[i] - cum[i - 1], f = seg > 0 ? (d - cum[i - 1]) / seg : 0;
    return [pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * f, pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * f];
  }

  // Extra travel time for one stop-to-stop segment, from slow traffic on its path.
  // Trams only count pieces that run in the road.
  function segmentExtra(pts, cum, durMs, { traffic, embedded, isTram }) {
    const total = cum && cum.length ? cum[cum.length - 1] : 0;
    if (!(total > 0) || !(durMs > 0) || !traffic || !traffic.size) return 0;
    let extra = 0;
    for (let from = 0; from < total; from += PIECE_M) {
      const len = Math.min(PIECE_M, total - from), p = pointAlong(pts, cum, from + len / 2);
      const lv = levelNear(traffic, p[0], p[1], 15, bearingOf(pointAlong(pts, cum, from), pointAlong(pts, cum, from + len)));
      if (lv === null || lv >= BASELINE) continue;
      if (isTram && !onEmbedded(embedded, p[0], p[1])) continue;
      extra += durMs * (len / total) * (BASELINE / lv - 1);
    }
    return extra;
  }

  // Distances along the path (whole metres, sorted) of traffic lights within maxM of it.
  function signalsOnPath(pts, cum, signals, maxM = 20) {
    const out = [];
    for (const s of signals || []) {
      let best = null;
      for (let i = 1; i < pts.length; i++) {
        const r = distToSeg(s, pts[i - 1], pts[i]);
        if (r.d <= maxM && (best === null || r.d < best.d)) best = { d: r.d, along: cum[i - 1] + r.t * (cum[i] - cum[i - 1]) };
      }
      if (best) out.push(Math.round(best.along));
    }
    out.sort((a, b) => a - b);
    return out.filter((v, i) => i === 0 || v - out[i - 1] >= 30);
  }

  // Distance travelled after elapsedMs on a segment of `total` metres lasting durMs, pausing
  // dwellMs at each light (all pauses together at most half the segment), arriving exactly at durMs.
  function distAt(total, durMs, stopsAtM, dwellMs, elapsedMs) {
    if (!(total > 0) || !(durMs > 0)) return Math.max(0, total || 0);
    const t = Math.max(0, Math.min(durMs, elapsedMs));
    const stops = (stopsAtM || []).filter(s => s > 0 && s < total);
    const dwell = stops.length ? Math.min(dwellMs, 0.5 * durMs / stops.length) : 0;
    const speed = total / (durMs - dwell * stops.length);
    let pos = 0, time = 0;
    for (const s of stops) {
      const dt = (s - pos) / speed;
      if (t <= time + dt) return pos + (t - time) * speed;
      time += dt; pos = s;
      if (t <= time + dwell) return pos;
      time += dwell;
    }
    return Math.min(total, pos + (t - time) * speed);
  }

  // Cumulative extra time after each segment of a trip ({pts, cum, dep, arr}), capped at CAP_MS.
  // startMs: delay already picked up before the first segment (remembered from earlier fetches).
  function tripExtras(segs, opts, startMs = 0) {
    const out = [];
    let e = Math.min(CAP_MS, startMs || 0);
    for (const s of segs || []) {
      e = Math.min(CAP_MS, e + segmentExtra(s.pts, s.cum, s.arr - s.dep, opts));
      out.push(e);
    }
    return out;
  }

  // Traffic delay a trip has picked up by the time it reaches stopId (all of it if the stop lies beyond its known segments).
  function extraAtStop(segs, extras, stopId) {
    if (!extras || !extras.length) return 0;
    const k = segs.findIndex(x => x.from.stopId === stopId);
    if (k >= 0) return k ? extras[k - 1] : 0;
    const j = segs.findIndex(x => x.to.stopId === stopId);
    return j >= 0 ? extras[j] : extras[extras.length - 1];
  }

  // Time of day in Leipzig, as in tools/record_delays.py.
  const berlin = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Berlin', weekday: 'short', hour: '2-digit', hourCycle: 'h23' });
  function lagBucket(ms) {
    const p = Object.fromEntries(berlin.formatToParts(ms).map(x => [x.type, x.value])), h = +p.hour;
    if (p.weekday === 'Sat' || p.weekday === 'Sun') return 'we';
    return h >= 6 && h < 9 ? 'am' : h >= 15 && h < 19 ? 'pm' : 'day';
  }

  // How much later than its live forecast a line usually arrives (ms): on this stretch if known, else for the whole line.
  function usualLag(lag, line, bucket, from, to) {
    return 1000 * (lag[`${line}|${from}>${to}|${bucket}`] ?? lag[`${line}|${bucket}`] ?? 0);
  }

  // Delay after each segment: the larger of the traffic delay and the line's usual lag. Both estimate the
  // same missing delay, so they are never added up. A vehicle can win back at most half of a segment's time.
  function withUsualLag(segs, trafficExtra, lag, line, bucket) {
    let prev = 0;
    return segs.map((s, k) => prev = Math.max(trafficExtra ? trafficExtra[k] : 0,
      usualLag(lag, line, bucket, s.from.stopId, s.to.stopId), prev - (s.arr - s.dep) / 2));
  }

  root.Traffic = { lagBucket, usualLag, withUsualLag, buildIndex, levelNear, buildEmbedded, onEmbedded, segmentExtra, signalsOnPath, distAt, tripExtras, extraAtStop, CAP_MS, BASELINE };
})(typeof window !== 'undefined' ? window : this);
