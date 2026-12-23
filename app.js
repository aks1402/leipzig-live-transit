'use strict';
{
// ---------- constants ----------
const API = 'https://api.transitous.org/api/v1';
const TZ = 'Europe/Berlin';
const CITY = { lat: 51.3397, lon: 12.3731 };
const CITY_BOUNDS = { s: 51.26, w: 12.20, n: 51.44, e: 12.56 };
const STYLES = { light: 'https://tiles.openfreemap.org/styles/positron', dark: 'https://tiles.openfreemap.org/styles/dark' };
const PALETTE = {
  light: { bg: '#F3F0FC', land: '#EEEAFA', water: '#BCD5F5', park: '#D2EBCD', bld: '#DCD3FA', bldTop: '#E9E3FF' },
  dark:  { bg: '#15131F', land: '#1A1826', water: '#1E2B47', park: '#1B2B24', bld: '#2E2944', bldTop: '#37315A' },
};
const MODES = {
  TRAM:  { label: 'Tram',   plural: 'Trams',   color: '#E2001A', icon: 'tram' },
  BUS:   { label: 'Bus',    plural: 'Buses',   color: '#8E3FA8', icon: 'directions_bus' },
  SBAHN: { label: 'S-Bahn', plural: 'S-Bahn',  color: '#00965E', icon: null },
  TRAIN: { label: 'Train',  plural: 'Trains',  color: '#1F5FBF', icon: 'train' },
  OTHER: { label: 'Other',  plural: 'Other',   color: '#8A8A8A', icon: 'directions_bus' },
};
const TILES = [
  { k: 'TRAM', label: 'Tram', icon: 'tram', color: '#E2001A' },
  { k: 'BUS', label: 'Bus', icon: 'directions_bus', color: '#8E3FA8' },
  { k: 'SBAHN', label: 'S-Bahn', s: true, color: '#00965E' },
  { k: 'TRAIN', label: 'Train', icon: 'train', color: '#1F5FBF' },
  { k: 'walk', label: 'Walk', icon: 'directions_walk', color: '#E8710A' },
  { k: 'bike', label: 'Bike', icon: 'pedal_bike', color: '#0B8DCD' },
  { k: 'deps', label: 'Departures', icon: 'schedule', color: '#6B4EFF' },
  { k: 'map', label: 'Map', icon: 'layers', color: '#6B4EFF' },
];
function cat(m) {
  switch (m) {
    case 'TRAM': case 'CABLE_CAR': case 'FUNICULAR': return 'TRAM';
    case 'BUS': case 'COACH': case 'TROLLEYBUS': case 'ODM': return 'BUS';
    case 'METRO': case 'SUBURBAN': case 'SUBWAY': return 'SBAHN';
    case 'REGIONAL_RAIL': case 'REGIONAL_FAST_RAIL': case 'RAIL':
    case 'HIGHSPEED_RAIL': case 'LONG_DISTANCE': case 'NIGHT_RAIL': return 'TRAIN';
    default: return 'OTHER';
  }
}
const EMPTY = { type: 'FeatureCollection', features: [] };

// ---------- helpers ----------
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const hhmm = t => new Date(t).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit', timeZone: TZ });
const debounce = (fn, ms) => { let h; return (...a) => { clearTimeout(h); h = setTimeout(() => fn(...a), ms); }; };
const short = n => String(n ?? '').replace(/^Leipzig,\s*/, '');
const hex6 = c => (typeof c === 'string' && /^[0-9a-f]{6}$/i.test(c)) ? c.toLowerCase() : null;
function textOn(hex) {
  const n = parseInt(hex.replace('#', ''), 16), r = n >> 16, g = (n >> 8) & 255, b = n & 255;
  return (0.299 * r + 0.587 * g + 0.114 * b) > 165 ? '#111111' : '#ffffff';
}
function lineColor(color, c) { return '#' + (hex6(color) || MODES[c].color.slice(1)); }
function badge(name, color, c) {
  const bg = lineColor(color, c);
  return `<span class="badge" style="background:${bg};color:${textOn(bg)}">${esc(name || MODES[c].label)}</span>`;
}
function dist(a, b) { // metres between [lat,lon] pairs
  const R = 6371000, k = Math.PI / 180, dLat = (b[0] - a[0]) * k, dLon = (b[1] - a[1]) * k;
  const x = Math.sin(dLat / 2) ** 2 + Math.cos(a[0] * k) * Math.cos(b[0] * k) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(x));
}
const fmtDist = m => m < 1000 ? `${Math.round(m / 10) * 10} m` : `${(m / 1000).toFixed(1)} km`;
// Timetable times are whole minutes ("07:06"); trams and buses actually leave during that minute.
const MINUTE_MID = 30000;
// The live feed sometimes marks a vehicle as early; LVB trams and buses don't leave early, so never show one earlier than its timetable.
const notEarly = (t, st) => (st && t < st ? st : t);
// "now" only once the departure minute has begun
const inMin = t => { const m = Math.round((t + MINUTE_MID - Date.now()) / 60000); return m <= 0 ? 'now' : `${m} min`; };
function delayHtml(actual, sched) {
  if (!sched || !actual) return '';
  const d = Math.round((actual - sched) / 60000);
  if (d >= 1) return ` <span class="late">+${d}</span>`;
  return ' <span class="ontime">on time</span>';
}
function decode(str, precision = 5) { // Google polyline → [[lat,lon]], float-safe for precision 7
  const f = Math.pow(10, precision), out = [];
  let i = 0, lat = 0, lon = 0;
  const next = () => { let res = 0, mul = 1, b; do { b = str.charCodeAt(i++) - 63; res += (b & 31) * mul; mul *= 32; } while (b >= 32); return (res % 2) ? -(res + 1) / 2 : res / 2; };
  while (i < str.length) { lat += next(); lon += next(); out.push([lat / f, lon / f]); }
  return out;
}
function cumDist(pts) { const c = [0]; for (let i = 1; i < pts.length; i++) c.push(c[i - 1] + dist(pts[i - 1], pts[i])); return c; }
function pointAt(pts, cum, d) {
  if (pts.length < 2) return pts[0];
  let i = 1; while (i < cum.length - 1 && cum[i] < d) i++;
  const a = pts[i - 1], b = pts[i], len = cum[i] - cum[i - 1], r = len ? Math.min(1, Math.max(0, (d - cum[i - 1]) / len)) : 0;
  return [a[0] + (b[0] - a[0]) * r, a[1] + (b[1] - a[1]) * r];
}
function bearing(a, b) {
  const k = Math.PI / 180, y = Math.sin((b[1] - a[1]) * k) * Math.cos(b[0] * k);
  const x = Math.cos(a[0] * k) * Math.sin(b[0] * k) - Math.sin(a[0] * k) * Math.cos(b[0] * k) * Math.cos((b[1] - a[1]) * k);
  return Math.atan2(y, x) / k;
}
function circle(c, r, n = 64) { // polygon ring [lon,lat]
  const out = [];
  for (let i = 0; i <= n; i++) {
    const t = (i / n) * 2 * Math.PI;
    out.push([c[1] + (r / (111320 * Math.cos(c[0] * Math.PI / 180))) * Math.cos(t), c[0] + (r / 110540) * Math.sin(t)]);
  }
  return out;
}
async function api(path, params) {
  const u = new URL(API + path);
  for (const [k, v] of Object.entries(params)) if (v != null) u.searchParams.set(k, v);
  const ctl = new AbortController(), to = setTimeout(() => ctl.abort(), 25000);
  try {
    const r = await fetch(u, { signal: ctl.signal });
    if (!r.ok) throw new Error(`server said ${r.status}`);
    return await r.json();
  } finally { clearTimeout(to); }
}
let toastTimer;
function toast(msg, ms = 3500) {
  const t = $('#toast'); t.textContent = msg; t.hidden = false;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.hidden = true; }, ms);
}
const store = {
  get(k, d) { try { const v = localStorage.getItem('llt.' + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem('llt.' + k, JSON.stringify(v)); } catch (e) {} },
};

// ---------- state ----------
const settings = Object.assign({ theme: 'system', buildings3d: true, tomtomKey: '', traffic: true, trafficLayer: false }, store.get('settings', {}));
const saved = Object.assign({ home: null, work: null, favs: [] }, store.get('places', {}));
const saveSettings = () => store.set('settings', settings);
const savePlaces = () => { store.set('places', saved); renderHomeSub(); };
let me = null, meAcc = 0, depLoadedAt = null, watchId = null, pick = null, geoFailed = false;
let focus = null;           // TRAM | BUS | SBAHN | TRAIN | null
let view = 'near';
let trips = new Map(), lastFetch = 0, fetchErr = null, visibleCount = 0;
let routeGeo = EMPTY, walkGeo = EMPTY, bikeGeo = EMPTY;

// ---------- theme ----------
const mq = matchMedia('(prefers-color-scheme: dark)');
const themeNow = () => settings.theme === 'system' ? (mq.matches ? 'dark' : 'light') : settings.theme;
let styleTheme = themeNow();
function applyTheme() {
  const t = themeNow();
  document.documentElement.dataset.theme = t;
  $('meta[name=theme-color]').content = t === 'dark' ? '#121019' : '#F6F4FE';
  // diff:false forces a full reload so 'style.load' fires and our layers get re-added.
  if (map && styleTheme !== t) { styleTheme = t; map.setStyle(STYLES[t], { diff: false }); }
}
mq.addEventListener?.('change', applyTheme);

// ---------- map ----------
const map = new maplibregl.Map({
  container: 'map', style: STYLES[styleTheme], center: [CITY.lon, CITY.lat], zoom: 14.8, pitch: 55, bearing: -17,
  maxPitch: 70, attributionControl: false,
});
map.addControl(new maplibregl.AttributionControl({ compact: true, customAttribution: 'Transit: <a href="https://transitous.org" target="_blank">Transitous</a> / DELFI' }), 'bottom-left');
applyTheme();

// ---------- live traffic (TomTom flow tiles) ----------
// The key lives only in this phone's settings, never in the code.
let trafficBroken = false, trafficStamp = 0;
const trafficOn = () => !!settings.tomtomKey && settings.traffic && !trafficBroken;
const trafficUrl = () => `https://api.tomtom.com/traffic/map/4/tile/flow/relative/{z}/{x}/{y}.pbf?key=${encodeURIComponent(settings.tomtomKey)}&t=${trafficStamp}`;
const trafficOpacity = () => settings.trafficLayer ? ['case', ['<', ['coalesce', ['get', 'traffic_level'], 1], 0.7], 0.85, 0] : 0;
function addTraffic() {
  if (!settings.tomtomKey || trafficBroken || map.getSource('traffic')) return;
  trafficStamp = Math.floor(Date.now() / 180000);
  map.addSource('traffic', { type: 'vector', tiles: [trafficUrl()], maxzoom: 12, attribution: 'Traffic © TomTom' });
  // Always added (transparent when the map layer is off) so its tiles load for timing.
  map.addLayer({ id: 'traffic-line', type: 'line', source: 'traffic', 'source-layer': 'Traffic flow',
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: { 'line-width': ['interpolate', ['linear'], ['zoom'], 11, 1.5, 16, 5],
      'line-color': ['case', ['<', ['coalesce', ['get', 'traffic_level'], 1], 0.45], '#EF4444', '#F59E0B'], 'line-opacity': trafficOpacity() } },
    map.getLayer('route-case') ? 'route-case' : undefined);
}
function removeTraffic() {
  if (map.getLayer('traffic-line')) map.removeLayer('traffic-line');
  if (map.getSource('traffic')) map.removeSource('traffic');
}
// Road pieces slower than normal, as [lat, lon] lines with their speed fraction (0–1).
function trafficLines() {
  if (!trafficOn() || !map.getSource('traffic')) return [];
  const out = [];
  for (const f of map.querySourceFeatures('traffic', { sourceLayer: 'Traffic flow' })) {
    const lv = f.properties.road_closure ? 0 : f.properties.traffic_level;
    if (!(lv < Traffic.BASELINE)) continue;
    const g = f.geometry, parts = g.type === 'LineString' ? [g.coordinates] : g.type === 'MultiLineString' ? g.coordinates : [];
    const oneSide = f.properties.traffic_road_coverage === 'one_side';
    for (const c of parts) out.push({ coords: c.map(([x, y]) => [y, x]), level: lv, oneSide });
  }
  return out;
}
map.on('error', e => {
  if (e.sourceId !== 'traffic' || trafficBroken) return;
  const st = e.error && e.error.status;
  if (st === 401 || st === 403) {
    trafficBroken = true; removeTraffic(); toast('Traffic key not accepted — check it in Settings');
  }
});
setInterval(() => {
  const src = map.getSource('traffic');
  if (!src || document.visibilityState !== 'visible') return;
  const st = Math.floor(Date.now() / 180000);
  if (st !== trafficStamp) { trafficStamp = st; src.setTiles([trafficUrl()]); }
}, 30000);

function onStyle() {
  const P = PALETTE[styleTheme];
  for (const l of map.getStyle().layers) {
    const id = l.id;
    try {
      if (l.type === 'background') map.setPaintProperty(id, 'background-color', P.bg);
      else if (l.type === 'fill') {
        if (/water/.test(id)) map.setPaintProperty(id, 'fill-color', P.water);
        else if (/park|wood|grass|forest|cemetery|pitch|garden|meadow|scrub/.test(id)) map.setPaintProperty(id, 'fill-color', P.park);
        else if (/building/.test(id)) map.setPaintProperty(id, 'fill-color', P.bld);
        else if (/residential|landuse|landcover/.test(id)) map.setPaintProperty(id, 'fill-color', P.land);
      } else if (l.type === 'line' && /waterway|river/.test(id)) map.setPaintProperty(id, 'line-color', P.water);
    } catch (e) { /* layer without that property */ }
  }
  const firstSymbol = map.getStyle().layers.find(l => l.type === 'symbol')?.id;
  map.addLayer({
    id: 'bld3d', type: 'fill-extrusion', source: 'openmaptiles', 'source-layer': 'building', minzoom: 13.5,
    filter: ['!', ['has', 'hide_3d']],
    layout: { visibility: settings.buildings3d ? 'visible' : 'none' },
    paint: {
      'fill-extrusion-color': ['interpolate', ['linear'], ['coalesce', ['get', 'render_height'], 0], 0, P.bld, 60, P.bldTop],
      'fill-extrusion-height': ['interpolate', ['linear'], ['zoom'], 13.5, 0, 15, ['coalesce', ['get', 'render_height'], 0]],
      'fill-extrusion-base': ['coalesce', ['get', 'render_min_height'], 0],
      'fill-extrusion-opacity': 0.92,
    },
  }, firstSymbol);

  map.addSource('walk', { type: 'geojson', data: walkGeo });
  map.addLayer({ id: 'walk-fill', type: 'fill', source: 'walk', filter: ['==', ['geometry-type'], 'Polygon'],
    paint: { 'fill-color': '#E8710A', 'fill-opacity': ['get', 'o'] } });
  map.addLayer({ id: 'walk-line', type: 'line', source: 'walk', filter: ['==', ['geometry-type'], 'Polygon'],
    paint: { 'line-color': '#E8710A', 'line-width': 2, 'line-dasharray': [2, 2] } });
  map.addLayer({ id: 'walk-label', type: 'symbol', source: 'walk', filter: ['==', ['geometry-type'], 'Point'],
    layout: { 'text-field': ['get', 'label'], 'text-font': ['Noto Sans Bold'], 'text-size': 12, 'text-allow-overlap': true },
    paint: { 'text-color': '#B85600', 'text-halo-color': styleTheme === 'dark' ? '#15131F' : '#ffffff', 'text-halo-width': 2 } });

  map.addSource('route', { type: 'geojson', data: routeGeo });
  map.addLayer({ id: 'route-case', type: 'line', source: 'route', filter: ['all', ['==', ['geometry-type'], 'LineString'], ['!', ['get', 'walk']]],
    layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': styleTheme === 'dark' ? '#0d0b14' : '#ffffff', 'line-width': 11 } });
  map.addLayer({ id: 'route-line', type: 'line', source: 'route', filter: ['all', ['==', ['geometry-type'], 'LineString'], ['!', ['get', 'walk']]],
    layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': ['get', 'c'], 'line-width': 6 } });
  map.addLayer({ id: 'route-walk', type: 'line', source: 'route', filter: ['all', ['==', ['geometry-type'], 'LineString'], ['get', 'walk']],
    layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': styleTheme === 'dark' ? '#BBA9FF' : '#6B4EFF', 'line-width': 4, 'line-dasharray': [0.1, 2] } });
  map.addLayer({ id: 'route-stops', type: 'circle', source: 'route', filter: ['==', ['geometry-type'], 'Point'],
    paint: { 'circle-radius': 6, 'circle-color': '#ffffff', 'circle-stroke-color': ['get', 'c'], 'circle-stroke-width': 3 } });

  map.addSource('bikes', { type: 'geojson', data: bikeGeo });
  map.addLayer({ id: 'bikes', type: 'circle', source: 'bikes',
    paint: { 'circle-radius': ['case', ['get', 'free'], 5, 12], 'circle-color': ['case', ['>', ['get', 'n'], 0], '#0B8DCD', '#9AA6B2'],
      'circle-stroke-color': '#ffffff', 'circle-stroke-width': 2 } });
  map.addLayer({ id: 'bikes-n', type: 'symbol', source: 'bikes', filter: ['!', ['get', 'free']],
    layout: { 'text-field': ['to-string', ['get', 'n']], 'text-font': ['Noto Sans Bold'], 'text-size': 12, 'text-allow-overlap': true },
    paint: { 'text-color': '#ffffff' } });

  map.addSource('veh', { type: 'geojson', data: EMPTY });
  map.addLayer({ id: 'veh', type: 'symbol', source: 'veh', layout: {
    'icon-image': ['concat', 'pill-', ['get', 'c']], 'icon-text-fit': 'both', 'icon-text-fit-padding': [2, 6, 2, 6],
    'text-field': ['get', 'line'], 'text-font': ['Noto Sans Bold'], 'text-size': 11.5,
    'icon-allow-overlap': true, 'text-allow-overlap': true, 'icon-ignore-placement': true, 'text-ignore-placement': true,
    'symbol-sort-key': ['get', 'z'],
  }, paint: { 'text-color': ['get', 'tc'], 'icon-opacity': ['case', ['get', 'rt'], 1, 0.7], 'text-opacity': ['case', ['get', 'rt'], 1, 0.8] } });
  addTraffic();
  tick();
}
map.on('style.load', onStyle);

// Rounded "pill" backgrounds for vehicle labels, one per line colour, drawn on demand.
map.on('styleimagemissing', e => {
  const id = e.id; if (!id.startsWith('pill-')) return;
  const col = '#' + id.slice(5), s = 2, w = 32 * s, r = 9 * s, bw = 2 * s;
  const cv = document.createElement('canvas'); cv.width = cv.height = w;
  const x = cv.getContext('2d');
  const rr = (p, rad) => { x.beginPath(); x.roundRect(p, p, w - 2 * p, w - 2 * p, rad); };
  rr(1 * s, r + bw); x.fillStyle = 'rgba(0,0,0,.25)'; x.fill();
  rr(1.5 * s, r + bw - s); x.fillStyle = '#ffffff'; x.fill();
  rr(1.5 * s + bw, r); x.fillStyle = col; x.fill();
  const img = x.getImageData(0, 0, w, w);
  map.addImage(id, { width: w, height: w, data: img.data },
    { pixelRatio: s, stretchX: [[14 * s, 18 * s]], stretchY: [[14 * s, 18 * s]], content: [8 * s, 8 * s, 24 * s, 24 * s] });
});

// ---------- live vehicles ----------
async function loadVehicles() {
  const z = map.getZoom(), b = map.getBounds();
  let s = b.getSouth(), w = b.getWest(), n = b.getNorth(), e = b.getEast();
  if (z < 11.5 || (n - s) > 0.3) ({ s, w, n, e } = CITY_BOUNDS);
  const now = Date.now();
  try {
    const data = await api('/map/trips', {
      min: `${s.toFixed(5)},${w.toFixed(5)}`, max: `${n.toFixed(5)},${e.toFixed(5)}`,
      startTime: new Date(now - 60000 - (trafficOn() || hasLag() ? Traffic.CAP_MS : 0)).toISOString(), endTime: new Date(now + 120000).toISOString(), zoom: Math.max(Math.round(z), 14),
    });
    const next = new Map();
    for (const sg of data) {
      const pts = decode(sg.polyline || '', 5);
      if (!pts.length) continue;
      const sdep = Date.parse(sg.scheduledDeparture), sarr = Date.parse(sg.scheduledArrival);
      const seg = { from: sg.from, to: sg.to, dep: notEarly(Date.parse(sg.departure), sdep), arr: notEarly(Date.parse(sg.arrival), sarr),
        sdep, sarr, rt: sg.realTime, pts, cum: cumDist(pts) };
      for (const t of (sg.trips || [])) {
        let tr = next.get(t.tripId);
        if (!tr) { tr = { id: t.tripId, line: t.routeShortName || t.displayName || '', cat: cat(sg.mode), color: sg.routeColor, segs: [] }; next.set(t.tripId, tr); }
        tr.segs.push(seg);
      }
    }
    for (const tr of next.values()) tr.segs.sort((a, b2) => a.dep - b2.dep);
    trips = next; lastFetch = Date.now(); fetchErr = null;
    applyTraffic();
  } catch (err) { fetchErr = err; }
  tick();
}
const DWELL = { TRAM: 6000, BUS: 15000 };   // pause at each traffic light (trams mostly get priority)
function posAt(tr, t) {
  t -= MINUTE_MID; // leave and arrive in the middle of the timetable minute
  const E = tr.extra || [];
  for (let k = 0; k < tr.segs.length; k++) {
    const s = tr.segs[k], extra = E[k] || 0;
    const dep = s.dep + (k ? E[k - 1] || 0 : 0), arr = s.arr + extra;   // shifted by traffic delay so far
    if (arr < t) continue;
    const at = { seg: s, dep, arr, extra, depExtra: k ? E[k - 1] || 0 : 0, k };
    if (dep > t) return { ...at, ll: s.pts[0], moving: false };
    const total = s.cum[s.cum.length - 1], dur = Math.max(1, arr - dep);
    const d = DWELL[tr.cat] && s.lights ? Traffic.distAt(total, dur, s.lights, DWELL[tr.cat], t - dep) : total * (t - dep) / dur;
    return { ...at, ll: pointAt(s.pts, s.cum, d), moving: true };
  }
  return null;
}

// ---------- traffic lights and traffic delay per trip ----------
let roads = null, embIndex = null;
const lightCache = new Map();
fetch('data/leipzig-roads.json').then(r => r.json()).then(d => {
  roads = d; embIndex = Traffic.buildEmbedded(d.embedded); applyTraffic();
}).catch(() => {});
// Usual lag of the live feed per line and stretch, learned by tools/record_delays.py. Empty during its first week.
let lagModel = {};
const hasLag = () => Object.keys(lagModel).length > 0;
fetch('https://raw.githubusercontent.com/aks1402/leipzig-live-transit/delay-data/model.json').then(r => r.json()).then(d => {
  lagModel = d.lag || {}; applyTraffic(); tick(); renderNear();
}).catch(() => {});
function lightsFor(s) {
  const key = s.from.stopId + '>' + s.to.stopId + ':' + Math.round(s.cum[s.cum.length - 1]);
  if (lightCache.has(key)) return lightCache.get(key);
  let la0 = 90, la1 = -90, lo0 = 180, lo1 = -180;
  for (const [a, b] of s.pts) { la0 = Math.min(la0, a); la1 = Math.max(la1, a); lo0 = Math.min(lo0, b); lo1 = Math.max(lo1, b); }
  const near = roads.signals.filter(([a, b]) => a > la0 - 3e-4 && a < la1 + 3e-4 && b > lo0 - 5e-4 && b < lo1 + 5e-4);
  const v = near.length ? Traffic.signalsOnPath(s.pts, s.cum, near) : [];
  lightCache.set(key, v);
  return v;
}
// Recompute traffic-light positions and traffic delay for every trip in view.
// Traffic delay each trip had reached at each stop, kept across fetches so it isn't lost when
// passed segments drop out of the data window.
const delayMemo = new Map();      // tripId → Map(stopId → ms)
// Trips with a direct live report at a stop near you: never adjusted.
const predictedTrips = new Set();
function applyTraffic() {
  const on = trafficOn() && !!roads, bucket = Traffic.lagBucket(Date.now()), index = on ? Traffic.buildIndex(trafficLines()) : null;
  for (const id of delayMemo.keys()) if (!trips.has(id)) delayMemo.delete(id);
  for (const tr of trips.values()) {
    if (roads && DWELL[tr.cat]) for (const s of tr.segs) if (!s.lights) s.lights = lightsFor(s);
    tr.extra = tr.traffic = null;
    if (!(tr.cat === 'BUS' || tr.cat === 'TRAM') || predictedTrips.has(tr.id)) { delayMemo.delete(tr.id); continue; }
    if (on) addTrafficDelay(tr, index); else delayMemo.delete(tr.id);
    tr.extra = tr.segs[0].rt && hasLag() ? Traffic.withUsualLag(tr.segs, tr.traffic, lagModel, tr.line, bucket) : tr.traffic;
  }
}
function addTrafficDelay(tr, index) {
  const memo = delayMemo.get(tr.id) || new Map();
  tr.traffic = Traffic.tripExtras(tr.segs, { traffic: index, embedded: embIndex, isTram: tr.cat === 'TRAM' }, memo.get(tr.segs[0].from.stopId) || 0);
  tr.segs.forEach((x, k) => memo.set(x.to.stopId, tr.traffic[k]));
  delayMemo.set(tr.id, memo);
}
const delayWhy = (extra, traffic) => extra > (traffic || 0) ? 'usual delay' : 'traffic';   // shown after "+N min"
const reTraffic = debounce(() => { applyTraffic(); tick(); }, 500);
map.on('sourcedata', e => { if (e.sourceId === 'traffic' && e.isSourceLoaded) reTraffic(); });
const trafficMin = ms => Math.round((ms || 0) / 60000);
let routeLines = null;      // while a route is shown: only the lines it uses
const shown = c => !focus || c === focus;
const showTrip = tr => routeLines ? routeLines.has(tr.cat + '|' + tr.line) : shown(tr.cat);
function tick() {
  const t = Date.now(), feats = [];
  for (const tr of trips.values()) {
    const p = posAt(tr, t); tr.cur = p;
    if (!p || !showTrip(tr)) continue;
    const c = lineColor(tr.color, tr.cat);
    feats.push({ type: 'Feature', geometry: { type: 'Point', coordinates: [p.ll[1], p.ll[0]] },
      properties: { id: tr.id, line: tr.line || '•', c: c.slice(1), tc: textOn(c), rt: !!p.seg.rt, z: tr.cat === 'BUS' ? 1 : 2 } });
  }
  visibleCount = feats.length;
  map.getSource('veh')?.setData({ type: 'FeatureCollection', features: feats });
  updateLive(); followPopup();
}
function updateLive() {
  const el = $('#live'), ago = Math.round((Date.now() - lastFetch) / 1000);
  if (fetchErr && (!lastFetch || ago > 90)) { el.className = 'livepill bad'; $('#liveText').textContent = 'Live data offline · retrying'; return; }
  if (!lastFetch) return;
  el.className = 'livepill ok';
  $('#liveText').textContent = routeLines ? `Live · ${visibleCount} on your route's lines` : `Live · ${visibleCount} ${focus ? MODES[focus].plural.toLowerCase() : 'vehicles'}`;
}
setInterval(tick, 1000);
setInterval(loadVehicles, 20000);
map.on('moveend', debounce(loadVehicles, 700));
map.on('load', loadVehicles);

// vehicle popup that follows the vehicle
let popup = null, popupId = null;
function vehHtml(id) {
  const tr = trips.get(id); if (!tr || !tr.cur) return 'No longer in view';
  const c = tr.cur, s = c.seg, tm = trafficMin(c.moving ? c.extra : c.depExtra);
  let h = `${badge(tr.line, tr.color, tr.cat)} <b>${MODES[tr.cat].label}</b><br>`;
  h += c.moving
    ? `Next stop <b>${esc(short(s.to.name))}</b><br>arrives ${hhmm(c.arr)} · ${inMin(c.arr)}${delayHtml(c.arr - c.extra, s.sarr)}`
    : `At <b>${esc(short(s.from.name))}</b><br>leaves ${hhmm(c.dep)} · ${inMin(c.dep)}${delayHtml(c.dep - c.depExtra, s.sdep)}`;
  if (tm >= 1) h += `<br><span class="late">+${tm} min ${delayWhy(c.moving ? c.extra : c.depExtra, tr.traffic?.[c.moving ? c.k : c.k - 1])}</span>`;
  h += `<br><span style="color:var(--mut)">${s.rt ? '≈ position estimated from live delay' : '○ timetable only, no live data'}${me ? ' · ' + fmtDist(dist([me.lat, me.lon], tr.cur.ll)) + ' from you' : ''}</span>`;
  return h;
}
function openVeh(id) {
  const tr = trips.get(id); if (!tr?.cur) return;
  popup?.remove();
  popupId = id;
  const p = new maplibregl.Popup({ offset: 14, maxWidth: '260px' }).setLngLat([tr.cur.ll[1], tr.cur.ll[0]]).setHTML(vehHtml(id)).addTo(map);
  p.on('close', () => { if (popup === p) { popup = null; popupId = null; } });
  popup = p;
}
let popupTick = 0;
function followPopup() {
  if (!popup || !popupId) return;
  const tr = trips.get(popupId); if (!tr?.cur) return;
  popup.setLngLat([tr.cur.ll[1], tr.cur.ll[0]]);
  if (++popupTick % 5 === 0) popup.setHTML(vehHtml(popupId));
}
map.on('click', 'veh', e => { if (pick) return; openVeh(e.features[0].properties.id); });
map.on('mouseenter', 'veh', () => { map.getCanvas().style.cursor = 'pointer'; });
map.on('mouseleave', 'veh', () => { map.getCanvas().style.cursor = ''; });

// ---------- bottom sheet ----------
const sheet = $('#sheet');
const isWide = () => innerWidth >= 900;
let snap = 'peek', curY = 0;
function snapY(s) {
  const H = innerHeight;
  if (s === 'full') return Math.round(Math.max(70, H * 0.09));
  if (s === 'half') return Math.round(H * 0.38);
  return Math.round(H - $('#sheetTop').offsetHeight - 6);
}
function applyY(y, anim) {
  curY = y;
  sheet.style.transition = anim ? '' : 'none';
  sheet.style.transform = `translateY(${y}px)`;
  const cover = innerHeight - y;
  document.documentElement.style.setProperty('--cover', cover + 'px');
  $('#view').style.height = Math.max(0, cover - $('#sheetTop').offsetHeight) + 'px';
}
function setSnap(s, anim = true) {
  snap = s;
  sheet.classList.toggle('compact', s !== 'peek');
  if (isWide()) { document.documentElement.style.setProperty('--cover', '0px'); $('#view').style.height = ''; syncPadding(0); return; }
  applyY(snapY(s), anim);
  syncPadding();
}
// The map keeps one padding equal to the part the sheet covers, so centring and fitting use the visible area.
function mapPadding() {
  if (isWide()) return { top: 60, bottom: 20, left: 440, right: 20 };
  return { top: 70, bottom: Math.max(0, innerHeight - curY), left: 0, right: 0 };
}
function syncPadding(duration = 350) { if (!flying) map.easeTo({ padding: mapPadding(), duration }); }
let drag = null, suppressClick = false;
$('#sheetTop').addEventListener('pointerdown', e => {
  if (isWide() || e.button > 0) return;
  drag = { y0: e.clientY, start: curY, moved: false };
});
addEventListener('pointermove', e => {
  if (!drag) return;
  const dy = e.clientY - drag.y0;
  if (!drag.moved && Math.abs(dy) < 8) return;
  drag.moved = true;
  applyY(Math.min(snapY('peek') + 40, Math.max(snapY('full'), drag.start + dy)), false);
});
function endDrag(e) {
  if (!drag) return;
  const d = drag; drag = null;
  if (!d.moved) return;
  suppressClick = true; setTimeout(() => { suppressClick = false; }, 60);
  const dy = e.clientY - d.y0, order = ['full', 'half', 'peek'];
  let target;
  if (Math.abs(dy) > 50) {
    const ys = order.map(s => [s, snapY(s)]);
    target = dy < 0 ? (ys.filter(([, y]) => y < d.start - 10).sort((a, b) => b[1] - a[1])[0]?.[0] || 'full')
                    : (ys.filter(([, y]) => y > d.start + 10).sort((a, b) => a[1] - b[1])[0]?.[0] || 'peek');
  } else target = order.map(s => [s, Math.abs(snapY(s) - curY)]).sort((a, b) => a[1] - b[1])[0][0];
  setSnap(target);
}
addEventListener('pointerup', endDrag);
addEventListener('pointercancel', endDrag);
$('#sheetTop').addEventListener('click', e => { if (suppressClick) { e.stopPropagation(); e.preventDefault(); } }, true);
$('#grab').addEventListener('click', () => setSnap(snap === 'peek' ? 'half' : 'peek'));
addEventListener('resize', debounce(() => setSnap(snap, false), 100));

// ---------- views & tiles ----------
$('#tiles').innerHTML = TILES.map(t => `<button class="tile" data-k="${t.k}" style="--c:${t.color}">
  <span class="disc">${t.s ? '<b class="sb">S</b>' : `<span class="ms">${t.icon}</span>`}</span><span>${t.label}</span></button>`).join('');
function markTiles() {
  document.querySelectorAll('.tile').forEach(b => {
    const k = b.dataset.k;
    b.classList.toggle('on', k === focus || (k === 'walk' && view === 'walk') || (k === 'bike' && view === 'bike'));
  });
}
function show(v) {
  if (view === 'walk' && v !== 'walk') { walkGeo = EMPTY; map.getSource('walk')?.setData(EMPTY); }
  if (view === 'bike' && v !== 'bike') { bikeGeo = EMPTY; map.getSource('bikes')?.setData(EMPTY); }
  view = v;
  sheet.classList.toggle('searching', v === 'search');
  document.querySelectorAll('#view > section').forEach(s => { s.hidden = s.dataset.v !== v; });
  $('#view').scrollTop = 0;
  markTiles();
}
$('#tiles').addEventListener('click', e => {
  const b = e.target.closest('.tile'); if (!b) return;
  const k = b.dataset.k;
  if (MODES[k]) {
    focus = focus === k ? null : k;
    show('near'); renderNear(); tick();
    if (focus && snap === 'peek') setSnap('half');
  } else if (k === 'walk') {
    if (view === 'walk') { show('near'); setSnap('peek'); } else showWalk();
  } else if (k === 'bike') {
    if (view === 'bike') { show('near'); setSnap('peek'); } else showBike();
  } else if (k === 'deps') {
    focus = null; show('near'); renderNear(); tick(); setSnap('half');
  } else if (k === 'map') openMapOptions();
  markTiles();
});

// ---------- my location ----------
const meEl = document.createElement('div'); meEl.className = 'me';
let meMarker = null;
function setMe(lat, lon, acc, fly) {
  const moved = !depLoadedAt || dist(depLoadedAt, [lat, lon]) > 150;
  me = { lat, lon }; meAcc = acc || 0;
  if (!meMarker) meMarker = new maplibregl.Marker({ element: meEl }).setLngLat([lon, lat]).addTo(map);
  else meMarker.setLngLat([lon, lat]);
  if (fly) map.flyTo({ center: [lon, lat], zoom: 15.8, pitch: map.getPitch() || 55, duration: 1800 });
  if (moved) { depLoadedAt = [lat, lon]; loadDeps(); if (view === 'walk') showWalk(); if (view === 'bike') showBike(); }
  renderNearVeh();
}
function startGeo(userAsked) {
  if (!navigator.geolocation) { if (userAsked) startPick('me'); return; }
  let first = true;
  if (watchId != null) navigator.geolocation.clearWatch(watchId);
  watchId = navigator.geolocation.watchPosition(p => {
    setMe(p.coords.latitude, p.coords.longitude, p.coords.accuracy, first);
    first = false;
  }, err => {
    watchId = null; geoFailed = true;
    if (!me) { renderNear(); if (userAsked || err.code === 1) toast('Location is off. Tap ◎ and then tap the map where you are.'); }
  }, { enableHighAccuracy: true, maximumAge: 10000, timeout: 20000 });
}
$('#btnLocate').addEventListener('click', () => {
  if (me) map.flyTo({ center: [me.lon, me.lat], zoom: Math.max(map.getZoom(), 15.8) });
  else if (!geoFailed && watchId == null && navigator.geolocation) { startGeo(true); toast('Finding you…', 2000); }
  else startPick('me');
});
function startPick(what) {
  pick = what;
  map.getCanvas().style.cursor = 'crosshair';
  if (!isWide()) setSnap('peek');
  toast(what === 'me' ? 'Tap the map where you are' : `Tap the map to choose ${what === 'from' ? 'the start' : 'the destination'}`, 5000);
}
map.on('click', async e => {
  if (!pick) return;
  const what = pick; pick = null; map.getCanvas().style.cursor = '';
  $('#toast').hidden = true;
  const { lat, lng } = e.lngLat;
  if (what === 'me') { if (watchId != null) { navigator.geolocation.clearWatch(watchId); watchId = null; } setMe(lat, lng, 0, false); return; }
  const p = { name: `Pin ${lat.toFixed(4)}, ${lng.toFixed(4)}`, lat, lon: lng };
  setPlace(what, p);
  show('search'); setSnap('half');
  try {
    const r = (await api('/reverse-geocode', { place: `${lat},${lng}` }))[0];
    if (r && dist([lat, lng], [r.lat, r.lon]) < 150 && places[what] === p) { p.name = placeName(r); $('#' + what).value = p.name; }
  } catch (err) {}
});

// ---------- 2D / 3D ----------
function syncTilt() { $('#btnTilt').textContent = map.getPitch() > 10 ? '2D' : '3D'; }
$('#btnTilt').addEventListener('click', () => {
  const flat = map.getPitch() > 10;
  map.easeTo({ pitch: flat ? 0 : 55, bearing: flat ? 0 : -17, duration: 900 });
});
map.on('pitchend', syncTilt);

// ---------- departures near me ----------
let depData = [], depStops = [];
async function loadDeps() {
  if (!me) return;
  try {
    const stops = (await api('/reverse-geocode', { place: `${me.lat},${me.lon}`, type: 'STOP' }))
      .filter(s => s.type === 'STOP' && String(s.id).startsWith('de-DELFI'))
      .map(s => ({ ...s, d: dist([me.lat, me.lon], [s.lat, s.lon]) })).sort((a, b) => a.d - b.d);
    if (!stops.length || stops[0].d > 3000) { depData = []; depStops = []; $('#deps').innerHTML = '<p class="hint">No public transport stop within 3 km.</p>'; return; }
    depStops = stops.slice(0, 4);
    const r = await api('/stoptimes', { stopId: stops[0].id, n: 80, radius: 500 });
    const seen = new Set();
    depData = (r.stopTimes || []).filter(s => {
      const k = `${s.routeShortName}|${s.headsign}|${s.place.scheduledDeparture}`;
      if (seen.has(k)) return false; seen.add(k); return true;
    });
    predictedTrips.clear();
    for (const s of depData) if (isPredicted(s)) predictedTrips.add(s.tripId);
    applyTraffic(); renderNear();
  } catch (err) { $('#deps').innerHTML = `<p class="err">Couldn’t load departures (${esc(err.message)}).</p>`; }
}
function renderNear() {
  $('#nearTitle').textContent = focus ? `${MODES[focus].plural} near you` : 'Departures near you';
  $('#vehTitle').textContent = focus ? `Closest ${MODES[focus].plural.toLowerCase()}` : 'Closest vehicles';
  if (!me) {
    $('#nearStops').textContent = '';
    $('#deps').innerHTML = '<p class="hint">Allow location, or tap ◎ and then tap the map where you are, to see what leaves near you.</p>';
    $('#nearVeh').innerHTML = '';
    return;
  }
  $('#nearStops').textContent = depStops.length ? 'Stops within ~500 m: ' + depStops.map(s => `${short(s.name)} (${fmtDist(s.d)})`).join(', ') : '';
  const now = Date.now();
  const rows = depData
    .map(s => { const st = Date.parse(s.place.scheduledDeparture || s.place.scheduledArrival);
      const tr = !isPredicted(s) && trips.get(s.tripId), road = tr ? Traffic.extraAtStop(tr.segs, tr.traffic, s.place.stopId) : 0;
      const extra = tr ? Traffic.extraAtStop(tr.segs, tr.extra, s.place.stopId)
        : est(s) && (s.mode === 'TRAM' || s.mode === 'BUS') ? Traffic.usualLag(lagModel, s.routeShortName, Traffic.lagBucket(st)) : 0;
      return { s, st, extra, why: delayWhy(extra, road), t: notEarly(Date.parse(s.place.departure || s.place.arrival), st) + extra, c: cat(s.mode) }; })
    .filter(x => x.t > now - 30000 && shown(x.c)).sort((a, b) => a.t - b.t).slice(0, 25);
  $('#deps').innerHTML = rows.length ? rows.map(({ s, t, st, c, extra, why }) => {
    const cancelled = s.cancelled || s.tripCancelled || s.place.cancelled;
    return `<div class="item ${cancelled ? 'cancel' : ''}">${badge(s.routeShortName || s.displayName, s.routeColor, c)}
      <div class="mid"><div class="t1">${esc(s.headsign)}</div>
      <div class="t2">${esc(short(s.place.name))}${s.place.track ? ' · ' + esc(s.place.track) : ''}${s.realTime ? '' : ' · timetable'}</div></div>
      <div class="when"><div class="big"${est(s) ? ' title="Estimated: carried forward from an earlier live report"' : ''}>${cancelled ? 'cancelled' : (est(s) ? '≈ ' : '') + inMin(t) + (trafficMin(extra) >= 1 ? ` · +${trafficMin(extra)} ${why}` : '')}</div><div class="t2">${hhmm(t)}${s.realTime ? delayHtml(t - extra, st) : ''}</div></div></div>`;
  }).join('') : `<p class="hint">No upcoming ${focus ? MODES[focus].plural.toLowerCase() : 'departures'} from the stops near you.</p>`;
  renderNearVeh();
}
// live time reported for this stop (PREDICTED) vs. copied forward from an earlier report
const isPredicted = s => (s.place.departureTimestampReason || s.place.arrivalTimestampReason) === 'PREDICTED';
const est = s => s.realTime && !isPredicted(s);
function renderNearVeh() {
  if (!me || view !== 'near') return;
  const list = [];
  for (const tr of trips.values()) {
    if (!tr.cur || !shown(tr.cat)) continue;
    const d = dist([me.lat, me.lon], tr.cur.ll);
    if (d < 2000) list.push({ tr, d });
  }
  list.sort((a, b) => a.d - b.d);
  $('#nearVeh').innerHTML = list.length ? list.slice(0, 8).map(({ tr, d }) => {
    const s = tr.cur.seg, eta = inMin(tr.cur.arr);
    const what = tr.cur.moving ? `→ ${esc(short(s.to.name))} ${eta === 'now' ? 'arriving now' : 'in ' + eta}` : `waiting at ${esc(short(s.from.name))}`;
    return `<div class="item click" data-id="${esc(tr.id)}">${badge(tr.line, tr.color, tr.cat)}
      <div class="mid"><div class="t1" style="font-weight:500">${what}</div><div class="t2">${MODES[tr.cat].label}${s.rt ? ' · ≈ live delay' : ' · timetable'}</div></div>
      <div class="when"><b>${fmtDist(d)}</b></div></div>`;
  }).join('') : '<p class="hint">Nothing within 2 km right now.</p>';
}
$('#nearVeh').addEventListener('click', e => {
  const r = e.target.closest('[data-id]'); if (!r) return;
  const tr = trips.get(r.dataset.id); if (!tr?.cur) return;
  map.flyTo({ center: [tr.cur.ll[1], tr.cur.ll[0]], zoom: Math.max(map.getZoom(), 16) });
  openVeh(tr.id);
});
setInterval(() => { if (view === 'near') renderNear(); }, 15000);
setInterval(loadDeps, 30000);
setInterval(renderNearVeh, 3000);

// ---------- walk ----------
async function showWalk() {
  show('walk'); setSnap('half');
  if (!me) { $('#walkList').innerHTML = '<p class="hint">Turn on location (◎) first.</p>'; return; }
  const c = [me.lat, me.lon], rings = [[5, 400, 0.10], [10, 800, 0.06], [15, 1200, 0.03]];
  walkGeo = { type: 'FeatureCollection', features: rings.flatMap(([min, r, o]) => [
    { type: 'Feature', geometry: { type: 'Polygon', coordinates: [circle(c, r)] }, properties: { o } },
    { type: 'Feature', geometry: { type: 'Point', coordinates: [c[1], c[0] + r / 110540] }, properties: { label: `${min} min` } },
  ]) };
  map.getSource('walk')?.setData(walkGeo);
  map.fitBounds([[c[1] - 0.019, c[0] - 0.011], [c[1] + 0.019, c[0] + 0.011]], { padding: 30, pitch: 0, bearing: 0, duration: 1200 });
  $('#walkList').innerHTML = '<p class="hint">Finding stops…</p>';
  try {
    const stops = (await api('/reverse-geocode', { place: `${me.lat},${me.lon}`, type: 'STOP' }))
      .filter(s => s.type === 'STOP' && String(s.id).startsWith('de-DELFI'))
      .map(s => ({ ...s, d: dist(c, [s.lat, s.lon]) })).filter(s => s.d < 1300).sort((a, b) => a.d - b.d);
    $('#walkList').innerHTML = stops.length ? stops.map(s => `<div class="item"><span class="count" style="background:#E8710A">${Math.max(1, Math.round(s.d * 1.25 / 80))}′</span>
      <div class="mid"><div class="t1">${esc(short(s.name))}</div><div class="t2">${fmtDist(s.d)} · ${(s.modes || []).map(m => MODES[cat(m)].label).filter((v, i, a) => a.indexOf(v) === i).join(', ')}</div></div></div>`).join('')
      : '<p class="hint">No stops within a 15-minute walk.</p>';
  } catch (err) { $('#walkList').innerHTML = `<p class="err">Couldn’t load stops (${esc(err.message)}).</p>`; }
}

// ---------- bike (nextbike Leipzig) ----------
async function showBike() {
  show('bike'); setSnap('half');
  if (!me) { $('#bikeList').innerHTML = '<p class="hint">Turn on location (◎) first.</p>'; return; }
  $('#bikeList').innerHTML = '<p class="hint">Loading bikes…</p>';
  try {
    const r = await api('/rentals', { min: `${me.lat - 0.012},${me.lon - 0.02}`, max: `${me.lat + 0.012},${me.lon + 0.02}` });
    const nb = x => /nextbike/i.test(x.providerGroupId || '');
    const st = (r.stations || []).filter(nb).map(s => ({ ...s, d: dist([me.lat, me.lon], [s.lat, s.lon]) }))
      .sort((a, b) => (!a.numVehiclesAvailable - !b.numVehiclesAvailable) || a.d - b.d);
    const free = (r.vehicles || []).filter(v => nb(v) && !v.stationId);
    bikeGeo = { type: 'FeatureCollection', features: [
      ...st.map(s => ({ type: 'Feature', geometry: { type: 'Point', coordinates: [s.lon, s.lat] }, properties: { n: s.numVehiclesAvailable || 0, free: false } })),
      ...free.map(v => ({ type: 'Feature', geometry: { type: 'Point', coordinates: [v.lon, v.lat] }, properties: { n: 1, free: true } })),
    ] };
    map.getSource('bikes')?.setData(bikeGeo);
    map.flyTo({ center: [me.lon, me.lat], zoom: 15.3 });
    $('#bikeList').innerHTML = st.length ? st.slice(0, 12).map(s => `<div class="item click" data-ll="${s.lon},${s.lat}">
      <span class="count" style="background:${s.numVehiclesAvailable ? '#0B8DCD' : '#9AA6B2'}">${s.numVehiclesAvailable || 0}</span>
      <div class="mid"><div class="t1">${esc(s.name)}</div><div class="t2">${fmtDist(s.d)} · ${s.numVehiclesAvailable === 1 ? '1 bike' : (s.numVehiclesAvailable || 0) + ' bikes'} available</div></div></div>`).join('')
      + (free.length ? `<p class="hint">Plus ${free.length} free-floating bike${free.length === 1 ? '' : 's'} nearby (small dots).</p>` : '')
      : '<p class="hint">No nextbike stations nearby.</p>';
  } catch (err) { $('#bikeList').innerHTML = `<p class="err">Couldn’t load bikes (${esc(err.message)}).</p>`; }
}
$('#bikeList').addEventListener('click', e => {
  const r = e.target.closest('[data-ll]'); if (!r) return;
  map.flyTo({ center: r.dataset.ll.split(',').map(Number), zoom: 17 });
});

// ---------- places & search ----------
const places = { from: null, to: null };
const pins = { from: null, to: null };
const myLoc = () => ({ name: 'My location', me: true });
function placeName(r) { return r.name + (r.type === 'ADDRESS' && r.houseNumber ? ' ' + r.houseNumber : ''); }
function placeArea(r) {
  const a = (r.areas || []).filter(x => x.adminLevel >= 6).sort((x, y) => y.adminLevel - x.adminLevel)[0];
  return [r.zip, a?.name].filter(Boolean).join(' ');
}
function setPlace(key, p) {
  places[key] = p;
  $('#' + key).value = p ? p.name : '';
  pins[key]?.remove(); pins[key] = null;
  if (p && !p.me) {
    const el = document.createElement('div'); el.className = 'pin';
    el.style.background = key === 'from' ? '#1D1B29' : '#6B4EFF'; el.innerHTML = `<b>${key === 'from' ? 'A' : 'B'}</b>`;
    pins[key] = new maplibregl.Marker({ element: el, anchor: 'bottom-left', offset: [-4, 4] }).setLngLat([p.lon, p.lat]).addTo(map);
  }
  $('#saveFav').hidden = !(places.to && !places.to.me);
}
// Address / stop search box with suggestions. onPick receives {name,lat,lon,id?} or 'me' / 'map'.
function attachSearch(input, box, onPick, extras = true) {
  let results = [], seq = 0;
  const render = () => {
    const ex = extras ? `<div data-x="me"><span class="ms">my_location</span><span>My location</span></div><div data-x="map"><span class="ms">location_on</span><span>Choose on map</span></div>` : '';
    const favs = [saved.home && { ...saved.home, label: 'Home', icon: 'home' }, saved.work && { ...saved.work, label: 'Work', icon: 'work' },
      ...saved.favs.map(f => ({ ...f, label: f.name, icon: 'star' }))].filter(Boolean);
    const q = input.value.trim();
    box.innerHTML = q.length < 2
      ? ex + favs.map((f, i) => `<div data-f="${i}"><span class="ms">${f.icon}</span><span>${esc(f.label)}${f.label !== f.name ? `<small>${esc(f.name)}</small>` : ''}</span></div>`).join('')
      : results.map((r, i) => `<div data-i="${i}"><span class="ms">${r.type === 'STOP' ? 'tram' : r.type === 'ADDRESS' ? 'home' : 'location_on'}</span><span>${esc(placeName(r))}<small>${esc(placeArea(r))}</small></span></div>`).join('') || '<div><span>No matches</span></div>';
    box._favs = favs;
    box.hidden = !box.innerHTML;
  };
  input.addEventListener('focus', () => { render(); if (!isWide() && input.closest('#sheet')) setSnap('full'); });
  input.addEventListener('input', debounce(async () => {
    const q = input.value.trim(), my = ++seq;
    if (q.length < 2) { results = []; render(); return; }
    try {
      const c = me || CITY;
      const r = await api('/geocode', { text: q, place: `${c.lat.toFixed(4)},${c.lon.toFixed(4)}`, placeBias: 5 });
      if (my !== seq) return;
      results = r.slice(0, 8); render();
    } catch (err) { box.innerHTML = `<div><span class="err">${esc(err.message)}</span></div>`; box.hidden = false; }
  }, 250));
  box.addEventListener('pointerdown', e => e.preventDefault());
  box.addEventListener('click', e => {
    const d = e.target.closest('div[data-i],div[data-f],div[data-x]'); if (!d) return;
    box.hidden = true; input.blur();
    if (d.dataset.x) return onPick(d.dataset.x);
    if (d.dataset.f) { const f = box._favs[+d.dataset.f]; return onPick({ name: f.name, lat: f.lat, lon: f.lon, id: f.id || null }); }
    const r = results[+d.dataset.i];
    onPick({ name: placeName(r), lat: r.lat, lon: r.lon, id: r.type === 'STOP' ? r.id : null });
  });
  input.addEventListener('blur', () => setTimeout(() => { box.hidden = true; }, 150));
  input.addEventListener('keydown', e => {
    if (e.key === 'Enter' && results.length) { const r = results[0]; box.hidden = true; input.blur(); onPick({ name: placeName(r), lat: r.lat, lon: r.lon, id: r.type === 'STOP' ? r.id : null }); }
  });
}
for (const key of ['from', 'to']) {
  attachSearch($('#' + key), $(`#${key}-sug`), v => {
    if (v === 'me') setPlace(key, myLoc());
    else if (v === 'map') { startPick(key); return; }
    else setPlace(key, v);
    if (places.from && places.to) plan(); else if (key === 'from') $('#to').focus();
  });
}
function openSearch({ from, to, go } = {}) {
  show('search');
  if (from !== undefined) setPlace('from', from);
  if (to !== undefined) setPlace('to', to);
  if (!places.from) setPlace('from', me ? myLoc() : null);
  if (go && places.from && places.to) { setSnap('half'); plan(); }
  else { setSnap('full'); setTimeout(() => (places.from ? $('#to') : $('#from')).focus(), 350); }
}
$('#goSomewhere').addEventListener('click', () => openSearch({ to: null }));
$('#goHome').addEventListener('click', () => {
  if (!saved.home) { toast('Set your home address first'); openSettings(true); return; }
  openSearch({ from: myLoc(), to: saved.home, go: true });
});
function swapPlaces() { const a = places.from, b = places.to; setPlace('from', b); setPlace('to', a); }
$('#btnSwap').addEventListener('click', () => {
  if (places.from && places.to) { swapPlaces(); openSearch({ go: true }); }
  else openSearch({ from: null, to: me ? myLoc() : null });
});
$('#swap2').addEventListener('click', () => { swapPlaces(); if (places.from && places.to) plan(); });
$('#searchBack').addEventListener('click', () => { clearRoute(); show(focus ? 'near' : 'near'); renderNear(); setSnap('peek'); });
let when = 'now';
$('#when').addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b) return;
  when = b.dataset.w;
  document.querySelectorAll('#when button').forEach(x => x.classList.toggle('on', x === b));
  const t = $('#whenTime'); t.hidden = when === 'now';
  if (!t.value) { const d = new Date(Date.now() + 15 * 60000); d.setSeconds(0, 0); t.value = new Date(d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16); }
});
$('#plan').addEventListener('click', plan);
$('#saveFav').addEventListener('click', () => {
  const p = places.to; if (!p || p.me) return;
  if (!saved.favs.some(f => f.name === p.name)) { saved.favs.push({ name: p.name, lat: p.lat, lon: p.lon, id: p.id || null }); savePlaces(); }
  toast(`Saved “${p.name}”`);
});

// ---------- journey planning ----------
let itins = [], routePts = [];
async function plan() {
  const out = $('#planOut');
  for (const k of ['from', 'to']) if (!places[k]) { out.innerHTML = `<p class="err">Choose ${k === 'from' ? 'where you start' : 'where you want to go'}.</p>`; return; }
  if ((places.from.me || places.to.me) && !me) { out.innerHTML = '<p class="err">Your location isn’t known yet. Tap ◎ first.</p>'; return; }
  const ref = p => p.me ? `${me.lat},${me.lon}` : (p.id || `${p.lat},${p.lon}`);
  out.innerHTML = '<p class="hint">Finding the fastest connections…</p>';
  if (!isWide() && snap === 'full') setSnap('half');
  try {
    const r = await api('/plan', {
      fromPlace: ref(places.from), toPlace: ref(places.to), numItineraries: 6,
      time: when === 'now' ? null : new Date($('#whenTime').value).toISOString(),
      arriveBy: when === 'arr' ? 'true' : null,
    });
    itins = (r.itineraries || []).filter(it => it.legs.some(l => l.mode !== 'WALK'));
    itins.sort((a, b) => Date.parse(a.endTime) - Date.parse(b.endTime) || a.duration - b.duration);
    const walk = (r.direct || []).find(d => d.legs?.every(l => l.mode === 'WALK'));
    if (!itins.length && !walk) { out.innerHTML = '<p class="hint">No connection found for that time.</p>'; clearRoute(); return; }
    const minDur = Math.min(...itins.map(i => i.duration));
    const shortestIdx = itins.length && itins[0].duration > minDur ? itins.findIndex(i => i.duration === minDur) : -1;
    let html = '';
    if (walk) html += `<div class="item"><span class="count" style="background:#E8710A"><span class="ms" style="font-size:22px">directions_walk</span></span><div class="mid"><div class="t1">Walk all the way · ${Math.round(walk.duration / 60)} min</div><div class="t2">${itins.length && walk.duration <= minDur ? 'Faster than any public transport option' : 'If you’d rather walk'}</div></div></div>`;
    html += itins.map((it, i) => {
      const start = Date.parse(it.startTime), end = Date.parse(it.endTime);
      const first = it.legs.find(l => l.mode !== 'WALK');
      const legs = it.legs.map(l => l.mode === 'WALK'
        ? `<span class="w"><span class="ms">directions_walk</span>${Math.max(1, Math.round(l.duration / 60))}</span>`
        : badge(l.routeShortName || l.displayName, l.routeColor, cat(l.mode))).join('<span class="w">›</span>');
      return `<div class="it ${i === 0 ? 'sel' : ''}" data-i="${i}">
        <div class="top"><span class="times">${hhmm(start)} – ${hhmm(end)}${i === 0 ? '<span class="tag fast">Fastest</span>' : ''}${i === shortestIdx ? '<span class="tag">Shortest trip</span>' : ''}</span><span class="dur">${Math.round(it.duration / 60)} min</span></div>
        <div class="legs">${legs}</div>
        <div class="sub">${it.transfers} change${it.transfers === 1 ? '' : 's'}${first ? ` · ${esc(first.routeShortName || '')} from ${esc(short(first.from.name))} ${hhmm(notEarly(Date.parse(first.startTime), Date.parse(first.scheduledStartTime)))}${first.realTime ? delayHtml(Date.parse(first.startTime), Date.parse(first.scheduledStartTime)) : ''}` : ''}</div>
        <span class="leave" data-t="${start}">${leaveText(start)}</span>
        <div class="detail" hidden></div>
      </div>`;
    }).join('');
    out.innerHTML = html;
    if (itins.length) selectItin(0);
  } catch (err) { out.innerHTML = `<p class="err">Route search failed (${esc(err.message)}).</p>`; }
}
function leaveText(t) {
  const m = Math.round((t - Date.now()) / 60000);
  return m < -1 ? 'Already left' : m <= 0 ? 'Leave now' : `Leave in ${m} min`;
}
setInterval(() => document.querySelectorAll('.leave').forEach(el => { el.textContent = leaveText(+el.dataset.t); }), 15000);
$('#planOut').addEventListener('click', e => {
  if (e.target.closest('[data-fly]')) { e.stopPropagation(); flyAlong(routePts); return; }
  const c = e.target.closest('.it'); if (c) selectItin(+c.dataset.i);
});
function selectItin(i) {
  const it = itins[i]; if (!it) return;
  document.querySelectorAll('.it').forEach(el => { const on = +el.dataset.i === i; el.classList.toggle('sel', on); el.querySelector('.detail').hidden = !on; });
  const box = document.querySelector(`.it[data-i="${i}"] .detail`);
  box.innerHTML = it.legs.map(l => {
    if (l.mode === 'WALK') return `<div class="lg"><span class="t">${hhmm(l.startTime)}</span><span>Walk ${Math.max(1, Math.round(l.duration / 60))} min${l.distance ? ` (${fmtDist(l.distance)})` : ''} to <b>${esc(l.to.name === 'END' ? 'your destination' : short(l.to.name))}</b></span></div>`;
    const c = cat(l.mode), n = (l.intermediateStops || []).length + 1;
    return `<div class="lg"><span class="t">${hhmm(notEarly(Date.parse(l.startTime), Date.parse(l.scheduledStartTime)))}</span><span>${badge(l.routeShortName || l.displayName, l.routeColor, c)} towards <b>${esc(short(l.headsign))}</b>${l.realTime ? delayHtml(Date.parse(l.startTime), Date.parse(l.scheduledStartTime)) : ''}
      <div class="t2">${esc(short(l.from.name))}${l.from.track ? ' (' + esc(l.from.track) + ')' : ''} → ${esc(short(l.to.name))} · ${n} stop${n === 1 ? '' : 's'} · arr ${hhmm(l.endTime)}${l.cancelled ? ' · <span class="late">cancelled</span>' : ''}</div></span></div>`;
  }).join('') + `<div class="lg"><span class="t">${hhmm(it.endTime)}</span><span>Arrive</span></div>
    <button class="btn tonal small" data-fly><span class="ms">play_arrow</span> Preview in 3D</button>`;
  // draw on map
  const feats = []; routePts = [];
  for (const l of it.legs) {
    const pts = l.legGeometry ? decode(l.legGeometry.points, l.legGeometry.precision || 5) : [[l.from.lat, l.from.lon], [l.to.lat, l.to.lon]];
    routePts.push(...pts);
    const walk = l.mode === 'WALK', c = walk ? '#6B4EFF' : lineColor(l.routeColor, cat(l.mode));
    feats.push({ type: 'Feature', geometry: { type: 'LineString', coordinates: pts.map(p => [p[1], p[0]]) }, properties: { walk, c } });
    if (!walk) feats.push({ type: 'Feature', geometry: { type: 'Point', coordinates: [l.from.lon, l.from.lat] }, properties: { c } });
  }
  routeGeo = { type: 'FeatureCollection', features: feats };
  routeLines = new Set(it.legs.filter(l => l.mode !== 'WALK').map(l => cat(l.mode) + '|' + (l.routeShortName || l.displayName || '')));
  tick();
  map.getSource('route')?.setData(routeGeo);
  fitRoute();
}
function fitRoute() {
  if (!routePts.length) return;
  let s = 90, w = 180, n = -90, e = -180;
  for (const [la, lo] of routePts) { s = Math.min(s, la); n = Math.max(n, la); w = Math.min(w, lo); e = Math.max(e, lo); }
  map.fitBounds([[w, s], [e, n]], { padding: 40, maxZoom: 16, pitch: 40, duration: 1200 });
}
function clearRoute() {
  flying = false; itins = []; routePts = []; routeGeo = EMPTY; routeLines = null; tick(); map.getSource('route')?.setData(EMPTY);
  $('#planOut').innerHTML = '';
}
// camera flight along the selected route
let flying = false;
function flyAlong(pts) {
  if (pts.length < 2) return;
  const cum = cumDist(pts), total = cum[cum.length - 1];
  const dur = Math.min(16000, Math.max(6000, total * 1.4)), t0 = performance.now();
  let brg = map.getBearing();
  if (!isWide()) setSnap('peek');
  map.setPadding({ top: 0, bottom: 0, left: 0, right: 0 });
  flying = true;
  const frame = now => {
    if (!flying) return;
    const f = Math.min(1, (now - t0) / dur), d = f * total;
    const a = pointAt(pts, cum, d), b = pointAt(pts, cum, Math.min(total, d + 250));
    let target = bearing(a, b), diff = ((target - brg + 540) % 360) - 180;
    brg += diff * 0.06;
    map.jumpTo({ center: [a[1], a[0]], zoom: 16.4, pitch: 62, bearing: brg });
    if (f < 1) requestAnimationFrame(frame);
    else { flying = false; setSnap('half'); fitRoute(); }
  };
  requestAnimationFrame(frame);
}
map.on('dragstart', () => { flying = false; });
map.on('touchstart', () => { flying = false; });

// ---------- modals: settings, saved places, map options ----------
function openModal(html) { $('#modalBody').innerHTML = html; $('#modal').hidden = false; }
function closeModal() { $('#modal').hidden = true; $('#modalBody').innerHTML = ''; }
$('#scrim').addEventListener('click', closeModal);
addEventListener('keydown', e => { if (e.key === 'Escape' && !$('#modal').hidden) closeModal(); });
const themeSeg = () => `<div class="seg" data-theme-seg>${['system', 'light', 'dark'].map(t => `<button data-t="${t}" class="${settings.theme === t ? 'on' : ''}">${t[0].toUpperCase() + t.slice(1)}</button>`).join('')}</div>`;
function wireCommon() {
  $('#modalBody').querySelector('[data-theme-seg]')?.addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    settings.theme = b.dataset.t; saveSettings(); applyTheme();
    b.parentElement.querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b));
  });
  const sw = $('#modalBody').querySelector('#sw3d');
  sw?.addEventListener('change', () => {
    settings.buildings3d = sw.checked; saveSettings();
    if (map.getLayer('bld3d')) map.setLayoutProperty('bld3d', 'visibility', sw.checked ? 'visible' : 'none');
  });
}
function openSettings(focusHome) {
  const pf = (key, label, icon) => `<div class="opt" style="display:block"><div style="display:flex;gap:12px;align-items:center"><span class="ms" style="color:var(--primary)">${icon}</span><b>${label}</b></div>
    <div class="placefield"><input id="pf-${key}" placeholder="Search an address or stop" value="${esc(saved[key]?.name || '')}" autocomplete="off"><div class="sug" id="pf-${key}-sug" hidden></div></div></div>`;
  openModal(`<h2>Settings</h2>
    <h3>Appearance</h3><div class="group" style="padding:12px">${themeSeg()}</div>
    <h3>Map</h3><div class="group"><label class="opt"><span class="ms">layers</span><span class="mid">3D buildings<div class="t2">Raised buildings when zoomed in</div></span><input type="checkbox" class="switch" id="sw3d" ${settings.buildings3d ? 'checked' : ''}></label></div>
    <h3>Live traffic</h3><div class="group">
      <div class="opt"><span class="ms">traffic</span><span class="mid placefield"><b>TomTom key</b><div class="t2" style="white-space:normal">Free from developer.tomtom.com. Stays on this phone only.</div>
        <input id="ttKey" type="password" autocomplete="off" spellcheck="false" placeholder="Paste your API key" value="${esc(settings.tomtomKey)}"></span></div>
      <label class="opt"><span class="ms">schedule</span><span class="mid">Use live traffic for times<div class="t2">Only adjusts estimated (≈) times</div></span><input type="checkbox" class="switch" id="swTraffic" ${settings.traffic ? 'checked' : ''}></label></div>
    <h3>Saved places</h3><div class="group">${pf('home', 'Home', 'home')}${pf('work', 'Work', 'work')}</div>
    <h3>About</h3><div class="group"><div class="opt"><span class="mid"><div class="t2" style="white-space:normal">Live data from Transitous (DELFI timetables with real-time updates). Map © OpenStreetMap contributors via OpenFreeMap. Your saved places stay on this phone only.</div></span></div></div>
    <div class="actions"><button class="btn" id="mClose">Done</button></div>`);
  wireCommon();
  for (const key of ['home', 'work']) {
    attachSearch($(`#pf-${key}`), $(`#pf-${key}-sug`), v => {
      if (v === 'me') { if (!me) return toast('Location unknown'); v = { name: key === 'home' ? 'Home (pinned here)' : 'Work (pinned here)', lat: me.lat, lon: me.lon }; }
      if (v === 'map') return;
      saved[key] = { name: v.name, lat: v.lat, lon: v.lon, id: v.id || null }; savePlaces();
      $(`#pf-${key}`).value = v.name; toast(`${key === 'home' ? 'Home' : 'Work'} saved`);
    }, true);
  }
  $('#ttKey').addEventListener('change', e => {
    settings.tomtomKey = e.target.value.trim(); trafficBroken = false; saveSettings();
    removeTraffic(); addTraffic(); toast(settings.tomtomKey ? 'Traffic key saved' : 'Traffic key removed');
  });
  $('#swTraffic').addEventListener('change', e => { settings.traffic = e.target.checked; saveSettings(); tick(); });
  $('#mClose').addEventListener('click', closeModal);
  if (focusHome) setTimeout(() => $('#pf-home').focus(), 300);
}
function openPlaces() {
  const row = (p, icon, label, k) => `<div class="opt" ${p ? `data-go="${k}" style="cursor:pointer"` : ''}><span class="ms">${icon}</span>
    <span class="mid"><b>${esc(label)}</b><div class="t2">${p ? esc(p.name) : 'Not set yet'}</div></span>
    ${k.startsWith('f') ? `<button class="icon" data-del="${k.slice(1)}" aria-label="Remove"><span class="ms" style="color:var(--mut)">delete</span></button>` : ''}</div>`;
  openModal(`<h2>Saved places</h2>
    <div class="group">${row(saved.home, 'home', 'Home', 'home')}${row(saved.work, 'work', 'Work', 'work')}</div>
    ${saved.favs.length ? `<h3>Favourites</h3><div class="group">${saved.favs.map((f, i) => row(f, 'star', f.name, 'f' + i)).join('')}</div>` : '<p class="hint">Save more places with “Save place” after searching for a destination.</p>'}
    <div class="actions"><button class="btn tonal" id="mEdit">Edit home &amp; work</button><button class="btn" id="mClose">Close</button></div>`);
  $('#modalBody').addEventListener('click', e => {
    const del = e.target.closest('[data-del]');
    if (del) { e.stopPropagation(); saved.favs.splice(+del.dataset.del, 1); savePlaces(); openPlaces(); return; }
    const go = e.target.closest('[data-go]'); if (!go) return;
    const k = go.dataset.go, p = k.startsWith('f') ? saved.favs[+k.slice(1)] : saved[k];
    closeModal(); openSearch({ from: myLoc(), to: { ...p }, go: true });
  });
  $('#mEdit').addEventListener('click', () => openSettings(true));
  $('#mClose').addEventListener('click', closeModal);
}
function openMapOptions() {
  openModal(`<h2>Map</h2>
    <div class="group"><label class="opt"><span class="ms">layers</span><span class="mid">3D buildings</span><input type="checkbox" class="switch" id="sw3d" ${settings.buildings3d ? 'checked' : ''}></label>
    <label class="opt"><span class="ms">traffic</span><span class="mid">Traffic<div class="t2">${settings.tomtomKey ? 'Slow roads in orange, very slow in red' : 'Add a TomTom key in Settings first'}</div></span><input type="checkbox" class="switch" id="swTrLayer" ${settings.trafficLayer ? 'checked' : ''} ${settings.tomtomKey ? '' : 'disabled'}></label>
    <div class="opt"><span class="ms">my_location</span><span class="mid">Camera</span><button class="btn tonal small" id="m2d">Flat 2D</button><button class="btn tonal small" id="m3d">Tilted 3D</button></div></div>
    <h3>Theme</h3><div class="group" style="padding:12px">${themeSeg()}</div>
    <div class="actions"><button class="btn" id="mClose">Done</button></div>`);
  wireCommon();
  $('#swTrLayer').addEventListener('change', e => {
    settings.trafficLayer = e.target.checked; saveSettings();
    if (map.getLayer('traffic-line')) map.setPaintProperty('traffic-line', 'line-opacity', trafficOpacity());
  });
  $('#m2d').addEventListener('click', () => { map.easeTo({ pitch: 0, bearing: 0 }); closeModal(); });
  $('#m3d').addEventListener('click', () => { map.easeTo({ pitch: 58, bearing: -17 }); closeModal(); });
  $('#mClose').addEventListener('click', closeModal);
}
$('#btnSettings').addEventListener('click', () => openSettings(false));
$('#btnPlaces').addEventListener('click', openPlaces);
function renderHomeSub() { $('#homeSub').textContent = saved.home ? short(saved.home.name) : 'Set your home in Settings'; }

// Local testing only: inject fake traffic lines, count traffic tile loads.
let trafficTileLoads = 0;
if (location.hostname === '127.0.0.1') map.on('sourcedata', e => { if (e.sourceId === 'traffic' && e.tile && e.tile.state === 'loaded') trafficTileLoads++; });
if (location.hostname === '127.0.0.1') window.__lltTest = {
  tileLoads: () => trafficTileLoads,
  setTraffic(lines) { const idx = Traffic.buildIndex(lines);
    for (const tr of trips.values()) tr.extra = tr.traffic = (tr.cat === 'BUS' || tr.cat === 'TRAM')
      ? Traffic.tripExtras(tr.segs, { traffic: idx, embedded: embIndex, isTram: tr.cat === 'TRAM' }) : null;
    tick(); renderNear(); return [...trips.values()].filter(t => t.extra && t.extra.at(-1) > 0).map(t => ({ line: t.line, cat: t.cat, extraMin: +(t.extra.at(-1) / 60000).toFixed(1) })); },
  setLag(lag) { lagModel = lag; applyTraffic(); tick(); renderNear(); },
  trafficRaw: () => map.getSource('traffic') ? map.querySourceFeatures('traffic', { sourceLayer: 'Traffic flow' }).map(f => ({ p: f.properties, g: f.geometry })) : null,
  trafficState: () => ({ hasKey: !!settings.tomtomKey, on: trafficOn(), broken: trafficBroken, source: !!map.getSource('traffic') }),
  popup: id => vehHtml(id).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim(),
  trips: () => [...trips.values()].map(t => ({ id: t.id, line: t.line, cat: t.cat, extra: t.extra ? t.extra[t.extra.length - 1] : 0, segs: t.segs.map(s => ({ pts: s.pts, cum: s.cum, lights: s.lights })) })),
};

// ---------- start ----------
renderHomeSub();
show('near'); renderNear();
requestAnimationFrame(() => setSnap('peek', false));
syncTilt();
startGeo(false);
}
