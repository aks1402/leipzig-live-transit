// Tests for traffic.js. Straight test paths run east along latitude 51.34.
var T = window.Traffic, pass = 0, fail = 0, log = [];
function eq(name, got, want, tol) {
  var ok = typeof want === 'boolean' || Array.isArray(want) ? JSON.stringify(got) === JSON.stringify(want)
    : (typeof got === 'number' && isFinite(got) && Math.abs(got - want) <= (tol || 0));
  ok ? pass++ : fail++; log.push((ok ? 'ok   ' : 'FAIL ') + name + ' -> ' + JSON.stringify(got) + (ok ? '' : ' (want ' + JSON.stringify(want) + ')'));
}
var LAT = 51.34, M_LON = 1 / (111320 * Math.cos(LAT * Math.PI / 180));
function east(m) { return [LAT, 12.37 + m * M_LON]; }
function path(m) { var p = []; for (var i = 0; i <= m; i += 100) p.push(east(i)); return p; }
function cumOf(p) { var c = [0]; for (var i = 1; i < p.length; i++) c.push(c[i - 1] + 100); return c; }
var P = path(1000), C = cumOf(P);
function idx(level) { return T.buildIndex([{ coords: [east(-50), east(1050)], level: level }]); }
var EMB = T.buildEmbedded([[east(-50), east(1050)]]), NONE = T.buildEmbedded([]);

// segmentExtra — buses
eq('bus, road at 0.5 vs normal city 0.7: +40%', T.segmentExtra(P, C, 120000, { traffic: idx(0.5), embedded: NONE, isTram: false }), 48000, 1500);
eq('bus, road at normal city speed 0.7: no extra', T.segmentExtra(P, C, 120000, { traffic: idx(0.7), embedded: NONE, isTram: false }), 0);
eq('bus, road at 0.9: no extra', T.segmentExtra(P, C, 120000, { traffic: idx(0.9), embedded: NONE, isTram: false }), 0);
eq('bus, no traffic tiles loaded: no extra', T.segmentExtra(P, C, 120000, { traffic: T.buildIndex([]), embedded: NONE, isTram: false }), 0);
eq('bus, level 0 (closed) clamps to 0.2', T.segmentExtra(P, C, 120000, { traffic: idx(0), embedded: NONE, isTram: false }), 300000, 8000);
eq('zero-length segment: no extra', T.segmentExtra([east(0), east(0)], [0, 0], 60000, { traffic: idx(0.5), embedded: NONE, isTram: false }), 0);
// trams
eq('tram on own track: no extra', T.segmentExtra(P, C, 120000, { traffic: idx(0.5), embedded: NONE, isTram: true }), 0);
eq('tram in the road: extra', T.segmentExtra(P, C, 120000, { traffic: idx(0.5), embedded: EMB, isTram: true }), 48000, 1500);
// levelNear / onEmbedded distances
eq('levelNear 10 m off the line', T.levelNear(idx(0.5), LAT + 10 / 111320, 12.37 + 500 * M_LON), 0.5, 1e-9);
eq('levelNear 40 m off the line is null', T.levelNear(idx(0.5), LAT + 40 / 111320, 12.37 + 500 * M_LON) === null, true);
eq('cap constant', T.CAP_MS, 180000);

// signalsOnPath
eq('only the light next to the path', T.signalsOnPath(P, C, [[LAT + 5 / 111320, east(300)[1]], [LAT + 200 / 111320, east(600)[1]]]), [300]);
eq('two lights 10 m apart count once', T.signalsOnPath(P, C, [east(300), east(310)]).length, 1);

// distAt
eq('distAt start', T.distAt(1000, 60000, [500], 6000, 0), 0, 1e-6);
eq('distAt end is the whole segment', T.distAt(1000, 60000, [500], 6000, 60000), 1000, 1e-6);
var mid = (60000 - 6000) / 2;
eq('distAt paused at the light (start)', T.distAt(1000, 60000, [500], 6000, mid + 100), 500, 1e-6);
eq('distAt paused at the light (end)', T.distAt(1000, 60000, [500], 6000, mid + 5900), 500, 1e-6);
var mono = true, prev = -1; for (var t = 0; t <= 60000; t += 500) { var d = T.distAt(1000, 60000, [200, 500, 800], 6000, t); if (d < prev - 1e-9) mono = false; prev = d; }
eq('distAt never goes backwards', mono, true);
var many = []; for (var i = 1; i <= 40; i++) many.push(i * 24);
eq('40 lights: still arrives on time', T.distAt(1000, 60000, many, 15000, 60000), 1000, 1e-6);
eq('40 lights: moving half the time at most', T.distAt(1000, 60000, many, 15000, 15000) > 0, true);
eq('zero-length, zero-duration: no NaN', T.distAt(0, 0, [], 6000, 10), 0);
eq('past the end clamps', T.distAt(1000, 60000, [], 6000, 90000), 1000, 1e-6);

// tripExtras — cumulative extra after each segment, capped
var seg = { pts: P, cum: C, dep: 0, arr: 120000 };
var O = { traffic: idx(0.5), embedded: NONE, isTram: false };
eq('tripExtras accumulates', T.tripExtras([seg, seg], O).map(Math.round), [48000, 96000]);
eq('tripExtras no traffic', T.tripExtras([seg, seg], { traffic: T.buildIndex([]), embedded: NONE, isTram: false }), [0, 0]);
eq('tripExtras empty trip', T.tripExtras([], O), []);

// extraAtStop — traffic delay reached by a given stop
var S3 = [{ from: { stopId: 'A' }, to: { stopId: 'B' } }, { from: { stopId: 'B' }, to: { stopId: 'C' } }], E3 = [60000, 150000];
eq('extraAtStop first stop: nothing yet', T.extraAtStop(S3, E3, 'A'), 0);
eq('extraAtStop middle stop', T.extraAtStop(S3, E3, 'B'), 60000);
eq('extraAtStop last known stop', T.extraAtStop(S3, E3, 'C'), 150000);
eq('extraAtStop stop beyond what we know', T.extraAtStop(S3, E3, 'Z'), 150000);
eq('extraAtStop no extras', T.extraAtStop(S3, null, 'B'), 0);

// tripExtras keeps delay already picked up before the first segment (carried over between fetches)
eq('tripExtras with carried-over delay', T.tripExtras([seg], O, 60000).map(Math.round), [108000]);
eq('tripExtras carried-over delay respects the cap', T.tripExtras([seg], O, 170000), [180000]);
var first = T.tripExtras([seg, seg, seg], { traffic: idx(0.5), embedded: NONE, isTram: false });
var next = T.tripExtras([seg, seg], { traffic: idx(0.5), embedded: NONE, isTram: false }, first[0]);
eq('dropping a passed segment keeps the same delay at later stops', next, first.slice(1));

// direction: TomTom one_side lines carry one direction of travel (drawn in that direction); full lines cover both
function west(level, oneSide) { return T.buildIndex([{ coords: [east(1050), east(-50)], level: level, oneSide: oneSide }]); }
function eastIdx(level, oneSide) { return T.buildIndex([{ coords: [east(-50), east(1050)], level: level, oneSide: oneSide }]); }
eq('jam on the opposite side does not delay an eastbound bus', T.segmentExtra(P, C, 120000, { traffic: west(0.35, true), embedded: NONE, isTram: false }), 0);
eq('jam in the same direction does', T.segmentExtra(P, C, 120000, { traffic: eastIdx(0.35, true), embedded: NONE, isTram: false }), 120000, 3000);
eq('whole-road line counts whichever way it is drawn', T.segmentExtra(P, C, 120000, { traffic: west(0.35, false), embedded: NONE, isTram: false }), 120000, 3000);
var cross = T.buildIndex([{ coords: [[LAT - 200 / 111320, east(525)[1]], [LAT + 200 / 111320, east(525)[1]]], level: 0.2, oneSide: false }]);
eq('a jammed cross street does not delay the bus', T.segmentExtra(P, C, 120000, { traffic: cross, embedded: NONE, isTram: false }), 0);
eq('levelNear without a bearing ignores direction', T.levelNear(west(0.35, true), LAT, 12.37 + 500 * M_LON), 0.35, 1e-9);

// usual lag of the live feed
eq('18:30 on a Tuesday is the evening rush', T.lagBucket(Date.parse('2026-12-22T17:30:00Z')) === 'pm', true);
eq('19:00 is not', T.lagBucket(Date.parse('2026-12-22T18:00:00Z')) === 'day', true);
eq('Sunday 08:00 is weekend', T.lagBucket(Date.parse('2026-12-27T07:00:00Z')) === 'we', true);
var LAG = { '3|pm': 30, '3|A>B|pm': 90 };
eq('known stretch', T.usualLag(LAG, '3', 'pm', 'A', 'B'), 90000);
eq('unknown stretch falls back to the line', T.usualLag(LAG, '3', 'pm', 'B', 'C'), 30000);
eq('unknown line: nothing', T.usualLag(LAG, '7', 'pm', 'A', 'B'), 0);
var LS = [['A', 'B'], ['B', 'C'], ['C', 'D']].map(function (x) { return { from: { stopId: x[0] }, to: { stopId: x[1] }, dep: 0, arr: 60000 }; });
eq('lag wins back at most half a segment, never jumps', T.withUsualLag(LS, null, LAG, '3', 'pm'), [90000, 60000, 30000]);
eq('larger of traffic and lag, not the sum', T.withUsualLag(LS, [20000, 120000, 120000], LAG, '3', 'pm'), [90000, 120000, 120000]);

log.join('\n') + '\nPASS ' + pass + ' / FAIL ' + fail;
