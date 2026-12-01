// Inlets, river mouths and harbour bars: the channel, the bar and the tidal current.
// Port of the Windows app's estuary.py (same method, same constants).
//
// Estuary mode forecasts the crossing of an inlet's bar for boats entering from sea or leaving
// from inland. From NOAA's charts and seabed data it finds:
// - the channel's outer marker (sea buoy) on NOAA's electronic charts, and the way through the
//   water from the picked point out to it, following the channel's bends
// - the throat: the narrowest cross-section of the inlet (its width, depth and area)
// - the channel's deepest line along that way, and the bar: the shallowest point seaward of
//   the throat. Without chart marks the channel is taken as straight through the point.
// - how far the wind can blow over the inland water to the inlet (fetch), for the chop a boat
//   meets on its way out
// The tidal current is estimated from the forecast tide outside: the bay fills and empties
// through the inlet, so the current follows the rate the sea level rises and falls, a little
// late, scaled so an average flood or ebb reaches the inlet's typical peak current (a setting).
// Seaward of the throat the ebb leaves as a plane jet (Albertson et al. 1950); the flood is
// drawn in from all round the mouth. Inside, the current follows the cross-section.
import * as bathy from './bathy.js';
import { fetchJSON } from './net.js';
import { offset, toLocal, unit } from './geo.js';

const ALONG_STEP = 25.0;      // m between cross-sections along the channel
const LAT_HALF = 500.0;       // cross-sections reach this far either side of the axis
const INLAND = 1500.0;        // how far inland of the throat the straight channel is drawn
const SEAWARD = 3500.0;       // cross-sections this far to sea; beyond, the axis only
const FAR = 12000.0;          // the straight axis runs this far to sea
const EXT_PAST_MARK = 1500.0; // the channel is drawn this far to sea past the outer marker
const ROUTE_DREF = 2.0;       // following the channel: water this deep costs twice as much
const MARK_PULL = 0.5;        // ... and water within 150 m of a channel mark costs this much
const MARK_RADIUS = 20000.0;  // chart marks looked up within this distance of the point
const MARK_HOP = 5000.0;      // ... and chained to it, each within this distance of the next
const MARK_REACH = 60000.0;   // a channel's buoys are followed out to sea at most this far

const CHART_URL = 'https://encdirect.noaa.gov/arcgis/rest/services/encdirect/{s}/MapServer/{l}/query';
// NOAA ENC Direct layers: [service, layer, kind] for lateral and safe water buoys and beacons
const MARK_LAYERS = [['enc_harbour', 1, 'lateral'], ['enc_harbour', 2, 'safe'],
  ['enc_harbour', 6, 'lateral'], ['enc_harbour', 7, 'safe'],
  ['enc_approach', 3, 'lateral'], ['enc_approach', 4, 'safe'],
  ['enc_approach', 8, 'lateral'], ['enc_approach', 9, 'safe'],
  ['enc_coastal', 1, 'lateral'], ['enc_coastal', 2, 'safe'],
  ['enc_coastal', 5, 'lateral'], ['enc_coastal', 6, 'safe'],
  ['enc_general', 1, 'lateral'], ['enc_general', 5, 'lateral'],
  ['enc_general', 6, 'safe']];

const RAD = Math.PI / 180;
const ray = (lat, lon, az, dist) => { const [ux, uy] = unit(az); return offset(lat, lon, ux * dist, uy * dist); };
const wet = (z) => z != null && z < 0;
const ll = (p) => [p[1], p[0]];                       // [lat, lon] -> [lon, lat]
const heading = (p, q) => ((Math.atan2(q[0] - p[0], q[1] - p[1]) / RAD) % 360 + 360) % 360;
const zOf = (v) => (v ? v.z : null);

// ------------------------------------------------------------ chart marks
// Buoys and beacons within `radius` m from NOAA's electronic navigational charts (harbour,
// approach, coastal and general scales). Empty if the service can't be reached.
export async function chartMarks(lat, lon, radius = MARK_RADIUS) {
  const [la0, lo0] = offset(lat, lon, -radius, -radius);
  const [la1, lo1] = offset(lat, lon, radius, radius);
  const env = `${lo0.toFixed(6)},${la0.toFixed(6)},${lo1.toFixed(6)},${la1.toFixed(6)}`;
  const answers = await Promise.all(MARK_LAYERS.map(async ([svc, lid, kind]) => {
    const params = { geometry: env, geometryType: 'esriGeometryEnvelope', inSR: 4326, outSR: 4326,
      spatialRel: 'esriSpatialRelIntersects', outFields: 'OBJNAM', returnGeometry: 'true', f: 'json' };
    try {
      const { data } = await fetchJSON(CHART_URL.replace('{s}', svc).replace('{l}', lid), params,
        { ttl: 30 * 86400, timeout: 60 });
      return [kind, data.features || []];
    } catch (e) {
      return [kind, []];
    }
  }));
  const out = [], seen = new Set();
  for (const [kind, feats] of answers) {
    for (const f of feats) {
      const g = f.geometry || {}, a = f.attributes || {};
      if (g.x == null || g.y == null) continue;
      const key = g.y.toFixed(4) + ',' + g.x.toFixed(4);
      if (seen.has(key)) continue;                // the same mark on charts of other scales
      seen.add(key);
      const name = String(a.OBJNAM || '').split(';')[0].trim() || (kind === 'safe' ? 'safe water buoy' : 'channel mark');
      out.push({ name, lat: g.y, lon: g.x, kind, depth: 0 });
    }
  }
  return out;
}

const markKey = (m) => m.lat.toFixed(4) + ',' + m.lon.toFixed(4);
const turn = (a, b) => Math.abs((((a - b + 180) % 360) + 360) % 360 - 180);

// The channel's outer marker (sea buoy) and the mark where the channel reaches open water.
// 1. The entrance: of the marks chained to the point (each within MARK_HOP of the next), the
//    nearest one out in open water (a mark in a lagoon or river sees land almost all round).
// 2. From there the buoys are followed out to sea, each next one within MARK_HOP (a safe water
//    mark within 1.6 MARK_HOP) and no more than 45 deg off the way the channel is heading, to
//    the last one: the outer marker. Not the deepest mark: a dredged channel can be deeper
//    inside the jetties than out at the sea buoy.
// more(lat, lon), when given, looks up more marks around a point, so a long channel is
// followed past the first search area (up to MARK_REACH from the point). With seawardAz only
// marks out that way count, and the channel heads that way.
// Returns [outer marker, entrance mark, all marks seen] or null.
export async function outerMarker(lat, lon, marks, seawardAz = null, more = null) {
  marks = marks.slice();
  const P = marks.map((m) => toLocal(lat, lon, m.lat, m.lon));
  const inset = new Set();
  marks.forEach((m, i) => { if (Math.hypot(...P[i]) <= MARK_HOP) inset.add(i); });
  const todo = [...inset];
  while (todo.length) {
    const i = todo.pop();
    for (let j = 0; j < marks.length; j++) {
      if (!inset.has(j) && Math.hypot(...P[j]) <= MARK_RADIUS &&
          Math.hypot(P[i][0] - P[j][0], P[i][1] - P[j][1]) <= MARK_HOP) {
        inset.add(j); todo.push(j);
      }
    }
  }
  let cand = [...inset];
  if (seawardAz != null) {
    cand = cand.filter((i) => Math.hypot(...P[i]) < 300 || turn(Math.atan2(P[i][0], P[i][1]) / RAD, seawardAz) <= 75);
  }
  if (!cand.length) return null;
  const vals = await bathy.sample(cand.map((i) => [marks[i].lon, marks[i].lat]));
  cand.forEach((i, j) => { const v = vals[j]; marks[i].depth = v && v.z < 0 ? -v.z : 0; });
  cand = cand.filter((i) => marks[i].depth > 1).sort((a, b) => Math.hypot(...P[a]) - Math.hypot(...P[b]));
  // 1. the entrance: the nearest mark that is out at sea. A quick look first (12 bearings,
  // 3 km) for all of them at once, then the full look for those that might be.
  const k = 6, nd = 12;
  const q = [];
  for (const i of cand) for (let d = 0; d < nd; d++) for (let j = 0; j < k; j++) q.push(ll(ray(marks[i].lat, marks[i].lon, d * 30, (j + 1) * 500)));
  const qv = q.length ? await bathy.sample(q) : [];
  const quick = new Map();
  cand.forEach((i, c) => {
    let free = 0;
    for (let d = 0; d < nd; d++) if (qv.slice((c * nd + d) * k, (c * nd + d + 1) * k).every((v) => wet(zOf(v)))) free++;
    quick.set(i, free);
  });
  let ent = null, heading = null;
  for (const i of cand.filter((i) => quick.get(i) >= 3).slice(0, 15)) {
    const free = await seaDirs(marks[i].lat, marks[i].lon);
    if (free.length >= 12) {
      ent = marks[i];
      const sx = free.reduce((a, d) => a + Math.sin(d * RAD), 0), sy = free.reduce((a, d) => a + Math.cos(d * RAD), 0);
      heading = seawardAz != null ? seawardAz : ((Math.atan2(sx, sy) / RAD) % 360 + 360) % 360;
      break;
    }
  }
  if (!ent) return null;
  // 2. follow the buoys out
  const seen = new Set(marks.map(markKey));
  const centres = [[lat, lon]];
  let cur = ent;
  const visited = new Set([markKey(ent)]);
  for (let step = 0; step < 300; step++) {
    if (more && centres.every((c) => Math.hypot(...toLocal(c[0], c[1], cur.lat, cur.lon)) > MARK_RADIUS - 2 * MARK_HOP)) {
      centres.push([cur.lat, cur.lon]);
      for (const m of await more(cur.lat, cur.lon)) if (!seen.has(markKey(m))) { seen.add(markKey(m)); marks.push(m); }
    }
    let best = null;
    for (const m of marks) {
      if (visited.has(markKey(m))) continue;
      const [e, n] = toLocal(cur.lat, cur.lon, m.lat, m.lon);
      const d = Math.hypot(e, n);
      if (d < 100 || d > (m.kind === 'safe' ? 1.6 : 1) * MARK_HOP) continue;
      const brg = ((Math.atan2(e, n) / RAD) % 360 + 360) % 360;
      const off = turn(brg, heading);
      if (off > 45) continue;
      const ahead = d * Math.cos(off * RAD);
      if (!best || ahead > best[0]) best = [ahead, m, brg];
    }
    if (!best) break;
    cur = best[1];
    visited.add(markKey(cur));
    heading = best[2];
    if (Math.hypot(...toLocal(lat, lon, cur.lat, cur.lon)) > MARK_REACH) break;
  }
  if (cur !== ent) {
    const v = (await bathy.sample([[cur.lon, cur.lat]]))[0];
    cur.depth = v && v.z < 0 ? -v.z : 0;
  }
  return [cur, ent, marks];
}

// The bearings (every 10 deg) with open water for `reach` m from the point. A mark out at sea
// has open water over at least a third of the compass; one in a lagoon or river sees land
// almost all round.
async function seaDirs(lat, lon, reach = 5000, step = 250) {
  const k = Math.trunc(reach / step);
  const q = [];
  for (let d = 0; d < 36; d++) for (let j = 0; j < k; j++) q.push(ll(ray(lat, lon, d * 10, (j + 1) * step)));
  const vals = await bathy.sample(q);
  const out = [];
  for (let d = 0; d < 36; d++) if (vals.slice(d * k, (d + 1) * k).every((v) => wet(zOf(v)))) out.push(d * 10);
  return out;
}

// a small binary heap of [cost, index]
class Heap {
  constructor() { this.a = []; }
  get size() { return this.a.length; }
  push(c, i) {
    const a = this.a;
    a.push([c, i]);
    let j = a.length - 1;
    while (j > 0) {
      const p = (j - 1) >> 1;
      if (a[p][0] <= a[j][0]) break;
      [a[p], a[j]] = [a[j], a[p]]; j = p;
    }
  }
  pop() {
    const a = this.a, top = a[0], last = a.pop();
    if (a.length) {
      a[0] = last;
      let j = 0;
      for (;;) {
        const l = 2 * j + 1, r = l + 1;
        let m = j;
        if (l < a.length && a[l][0] < a[m][0]) m = l;
        if (r < a.length && a[r][0] < a[m][0]) m = r;
        if (m === j) break;
        [a[m], a[j]] = [a[j], a[m]]; j = m;
      }
    }
    return top;
  }
}

// The way through the water from the point to the mark, keeping to the channel: the cheapest
// path over a grid of depths, where shallow water costs more and water by the channel's marks
// less (boats follow the buoys). Points [east, north] m from the point; null if no way through.
export async function waterRoute(lat, lon, mk, marks = []) {
  const [ex, ny] = toLocal(lat, lon, mk.lat, mk.lon);
  const m = 800;
  const e0 = Math.min(0, ex) - m, n0 = Math.min(0, ny) - m;
  const e1 = Math.max(0, ex) + m, n1 = Math.max(0, ny) + m;
  const cell = Math.max(25, Math.sqrt((e1 - e0) * (n1 - n0) / 16000));
  const nx = Math.trunc((e1 - e0) / cell) + 1, nn = Math.trunc((n1 - n0) / cell) + 1;
  const pts = [];
  for (let j = 0; j < nn; j++) for (let i = 0; i < nx; i++) pts.push(ll(offset(lat, lon, e0 + i * cell, n0 + j * cell)));
  const vals = await bathy.sample(pts);
  const depth = vals.map((v) => (v && v.z < -0.3 ? -v.z : null));
  const pull = new Array(depth.length).fill(1);
  const r = Math.max(1, Math.trunc(150 / cell));
  for (const mm of marks) {
    if (mm.kind !== 'lateral') continue;
    const [me, mn] = toLocal(lat, lon, mm.lat, mm.lon);
    const ci = Math.round((me - e0) / cell), cj = Math.round((mn - n0) / cell);
    for (let j = cj - r; j <= cj + r; j++) {
      for (let i = ci - r; i <= ci + r; i++) {
        if (i >= 0 && i < nx && j >= 0 && j < nn && (i - ci) ** 2 + (j - cj) ** 2 <= r * r) pull[j * nx + i] = MARK_PULL;
      }
    }
  }
  const idx = (e, n) => Math.min(nn - 1, Math.max(0, Math.round((n - n0) / cell))) * nx +
    Math.min(nx - 1, Math.max(0, Math.round((e - e0) / cell)));
  const s = idx(0, 0), g = idx(ex, ny);
  depth[s] = depth[s] || 0.5;
  depth[g] = depth[g] || 0.5;
  const best = new Map([[s, 0]]), prev = new Map();
  const heap = new Heap();
  heap.push(0, s);
  const steps = [];
  for (const di of [-1, 0, 1]) for (const dj of [-1, 0, 1]) if (di || dj) steps.push([di, dj, cell * Math.hypot(di, dj)]);
  while (heap.size) {
    const [c, kk] = heap.pop();
    if (kk === g) break;
    if (c > (best.has(kk) ? best.get(kk) : 1e18)) continue;
    const i = kk % nx, j = Math.trunc(kk / nx);
    for (const [di, dj, d] of steps) {
      const a = i + di, b = j + dj;
      if (a < 0 || a >= nx || b < 0 || b >= nn) continue;
      const k2 = b * nx + a;
      const h = depth[k2];
      if (h == null) continue;
      const c2 = c + d * (1 + (ROUTE_DREF / Math.max(h, 0.3)) ** 2) * pull[k2];
      if (c2 < (best.has(k2) ? best.get(k2) : 1e18)) { best.set(k2, c2); prev.set(k2, kk); heap.push(c2, k2); }
    }
  }
  if (!best.has(g)) return null;
  let path = [];
  let kk = g;
  while (kk !== s) { path.push([e0 + (kk % nx) * cell, n0 + Math.trunc(kk / nx) * cell]); kk = prev.get(kk); }
  path.push([0, 0]);
  path.reverse();
  path[path.length - 1] = [ex, ny];
  for (let it = 0; it < 4; it++) {           // smooth the grid's zig-zags
    const q = [path[0]];
    for (let i = 1; i < path.length - 1; i++) {
      q.push([(path[i - 1][0] + path[i][0] + path[i + 1][0]) / 3, (path[i - 1][1] + path[i][1] + path[i + 1][1]) / 3]);
    }
    q.push(path[path.length - 1]);
    path = q;
  }
  return path;
}

// Points every `step` m along a polyline, ending on its last point.
export function resample(path, step) {
  const out = [path[0]];
  let need = step;
  for (let i = 0; i + 1 < path.length; i++) {
    const [a, b] = path[i], [c, d] = path[i + 1];
    const seg = Math.hypot(c - a, d - b);
    let t = 0;
    while (seg - t >= need) {
      t += need;
      out.push([a + (c - a) * t / seg, b + (d - b) * t / seg]);
      need = step;
    }
    need -= seg - t;
  }
  const last = path[path.length - 1], o = out[out.length - 1];
  if (Math.hypot(o[0] - last[0], o[1] - last[1]) > step / 2) out.push(last);
  else out[out.length - 1] = last;
  return out;
}

// Lines through the point at each bearing: the width of water across it, and whether it has
// banks on both sides.
async function cuts(lat, lon, azs, half, st) {
  const m = Math.trunc(2 * half / st) + 1;
  const q = [];
  for (const az of azs) for (let k = 0; k < m; k++) q.push(ll(ray(lat, lon, az, -half + k * st)));
  const vals = await bathy.sample(q);
  return azs.map((_, j) => {
    const row = [];
    for (let k = 0; k < m; k++) row.push(zOf(vals[j * m + k]));
    const c = Math.trunc(m / 2);
    let lo = c, hi = c;
    while (lo > 0 && wet(row[lo - 1])) lo--;
    while (hi < m - 1 && wet(row[hi + 1])) hi++;
    return [(hi - lo + 1) * st, lo > 0 && hi < m - 1];
  });
}

async function across(lat, lon, az, coarse) {
  const [half, st] = coarse ? [6000, 150] : [600, 10];
  let [w, c] = (await cuts(lat, lon, [az + 90], half, st))[0];
  if (!c && !coarse) [w, c] = (await cuts(lat, lon, [az + 90], 4000, 80))[0];
  return w;
}

// Cross-sections of the channel at stations pts ([east, north] m from the point), each at right
// angles to its heading: the deepest line (followed from the picked station both ways), its
// depth, the width of water and the area below mean sea level.
async function sections(lat, lon, pts, heads, latHalf, iPick, trackM = null) {
  const latStep = latHalf / 25;
  const lats = [];
  for (let i = 0; i < 51; i++) lats.push(-latHalf + i * latStep);
  const q = [];
  pts.forEach(([e, n], i) => {
    const [lx, ly] = unit(heads[i] + 90);
    for (const l of lats) q.push(ll(offset(lat, lon, e + lx * l, n + ly * l)));
  });
  const vals = await bathy.sample(q);
  const nl = lats.length;
  const zgrid = pts.map((_, i) => vals.slice(i * nl, (i + 1) * nl).map(zOf));
  const thal = new Array(pts.length).fill(null);
  const win = trackM == null ? 7 : Math.max(1, Math.round(trackM / latStep));
  const deepest = (i, near) => {
    const lo = Math.max(0, near - win), hi = Math.min(nl - 1, near + win);
    let best = null;
    for (let j = lo; j <= hi; j++) {
      const z = zgrid[i][j];
      if (z != null && (best === null || z < zgrid[i][best])) best = j;
    }
    return best !== null ? best : near;
  };
  thal[iPick] = deepest(iPick, Math.trunc(nl / 2));
  for (let i = iPick + 1; i < pts.length; i++) thal[i] = deepest(i, thal[i - 1]);
  for (let i = iPick - 1; i >= 0; i--) thal[i] = deepest(i, thal[i + 1]);
  const zs = [], widths = [], areas = [], pos = [];
  pts.forEach(([e, n], i) => {
    const row = zgrid[i], j0 = thal[i], z0 = row[j0];
    const [lx, ly] = unit(heads[i] + 90);
    pos.push(offset(lat, lon, e + lx * lats[j0], n + ly * lats[j0]));
    zs.push(z0 != null ? z0 : 0);
    if (!wet(z0)) { widths.push(0); areas.push(0); return; }
    let a = j0, b = j0;
    while (a > 0 && wet(row[a - 1])) a--;
    while (b < nl - 1 && wet(row[b + 1])) b++;
    const closed = a > 0 && b < nl - 1;
    widths.push(closed ? (b - a + 1) * latStep : null);
    let sum = 0;
    for (let j = a; j <= b; j++) sum += -row[j];
    areas.push(sum * latStep);
  });
  return { zs, widths, areas, pos };
}

// Keep the deepest line within `limit` m of the route (a wide section can have a deeper hole
// off to one side that is not on the way).
async function nearRoute(lat, lon, pts, zs, pos, limit = 60) {
  const outZ = zs.slice(), outP = pos.slice();
  const redo = [];
  pts.forEach(([e, n], i) => {
    const [de, dn] = toLocal(lat, lon, pos[i][0], pos[i][1]);
    if (Math.hypot(de - e, dn - n) > limit) redo.push(i);
  });
  if (redo.length) {
    const vals = await bathy.sample(redo.map((i) => ll(offset(lat, lon, pts[i][0], pts[i][1]))));
    redo.forEach((i, j) => {
      outP[i] = offset(lat, lon, pts[i][0], pts[i][1]);
      outZ[i] = vals[j] ? vals[j].z : zs[i];
    });
  }
  return [outZ, outP];
}

async function snapToWater(lat, lon) {
  const s = (await bathy.sample([[lon, lat]]))[0];
  if (s && s.z <= -0.5) return [lat, lon];
  // off the water: the nearest point at least a metre deep within 600 m
  const grid = [];
  for (let j = -24; j <= 24; j++) for (let i = -24; i <= 24; i++) grid.push([i * 25, j * 25]);
  const vals = await bathy.sample(grid.map(([e, n]) => ll(offset(lat, lon, e, n))));
  let best = null;
  grid.forEach(([e, n], i) => {
    const v = vals[i];
    if (v && v.z < -1 && (best === null || e * e + n * n < best[0])) best = [e * e + n * n, e, n];
  });
  if (!best) throw new Error("No water found here. Tap in the inlet's channel (or switch Settings to Beach).");
  return offset(lat, lon, best[1], best[2]);
}

const NOT_INLET = "This doesn't look like an inlet: no channel with banks on both sides was found " +
  "near this point. Tap in the inlet's channel, set the seaward bearing by hand, or switch Settings to Beach.";

// Read the inlet's channel from (lat, lon), a point in it, out to sea. Where NOAA's charts show
// the channel's buoys, the channel is followed through the water from the point to its outer
// marker (sea buoy), bends and all, and the forecast covers that stretch. Otherwise the channel
// is taken as a straight line through the point, out past the bar.
export async function findInlet(lat, lon, seawardAz = null, coarse = false, progress = () => {}) {
  [lat, lon] = await snapToWater(lat, lon);
  if (!coarse) {
    progress("Looking up the channel's buoys on NOAA's charts…");
    let found = null;
    try {
      const marks = await chartMarks(lat, lon);
      found = marks.length ? await outerMarker(lat, lon, marks, seawardAz, (a, b) => chartMarks(a, b)) : null;
    } catch (e) { found = null; }
    if (found) {
      const [mk, ent, marks] = found;
      progress(`Following the channel out to ${mk.name}…`);
      const route = await routeVia(lat, lon, ent, mk, marks);
      if (route) {
        const inl = await routedInlet(lat, lon, route, mk, ent, progress);
        if (inl) return inl;
      }
    }
  }
  return straightInlet(lat, lon, seawardAz, coarse, progress);
}

// The way from the point to the channel's entrance mark, then on out to the outer marker: two
// legs, so the narrow part inside gets a fine grid even when the channel runs far out.
async function routeVia(lat, lon, ent, mk, marks) {
  const [e, n] = toLocal(lat, lon, ent.lat, ent.lon);
  const leg1 = Math.hypot(e, n) > 50 ? await waterRoute(lat, lon, ent, marks) : [[0, 0], [e, n]];
  if (!leg1) return null;
  if (mk === ent) return leg1;
  const leg2 = await waterRoute(ent.lat, ent.lon, mk, marks);
  if (!leg2) return null;
  return leg1.concat(leg2.slice(1).map(([a, b]) => [e + a, n + b]));
}

// The inlet along a route from the point, past the channel's entrance mark (where it meets
// open water), to the outer marker.
async function routedInlet(lat, lon, route, mk, ent, progress) {
  progress('Reading the channel and the bar…');
  const pts = resample(route, ALONG_STEP);
  const n = pts.length;
  const sMk = (n - 1) * ALONG_STEP;
  const heads = pts.map((_, i) => heading(pts[Math.max(0, i - 4)], pts[Math.min(n - 1, i + 4)]));
  const outAz = heading(pts[Math.max(0, n - 1 - Math.trunc(500 / ALONG_STEP))], pts[n - 1]);
  const [ee, en] = toLocal(lat, lon, ent.lat, ent.lon);
  let iEnt = 0;
  pts.forEach((p, i) => { if (Math.hypot(p[0] - ee, p[1] - en) < Math.hypot(pts[iEnt][0] - ee, pts[iEnt][1] - en)) iEnt = i; });
  // Cross-sections from the point to 2 km past the entrance, wide enough for the wider of the
  // channel at the point and the mouth at the entrance; beyond, open sea along the way.
  const iEnd = Math.min(n - 1, iEnt + Math.trunc(2000 / ALONG_STEP));
  const acr = await across(lat, lon, heads[0], false);
  const acrEnt = await across(ent.lat, ent.lon, heads[iEnt], false);
  const latHalf = Math.max(LAT_HALF, Math.min(4000, 0.8 * Math.max(acr, acrEnt)));
  const near = pts.slice(0, iEnd + 1);
  const sec = await sections(lat, lon, near, heads.slice(0, iEnd + 1), latHalf, 0, Math.min(100, latHalf));
  // the route already keeps to the channel: the deepest line must not wander off it
  let [zs, pos] = await nearRoute(lat, lon, near, sec.zs, sec.pos);
  const widths = sec.widths.slice(), areas = sec.areas.slice();
  zs = zs.slice(); pos = pos.slice();
  if (iEnd < n - 1) {
    // out at sea: the deepest water within 100 m either side of the way (the dredged channel)
    const offs = [-100, -50, 0, 50, 100];
    const q = [];
    for (let i = iEnd + 1; i < n; i++) {
      const [lx, ly] = unit(heads[i] + 90);
      for (const o of offs) q.push(offset(lat, lon, pts[i][0] + lx * o, pts[i][1] + ly * o));
    }
    const rv = await bathy.sample(q.map(ll));
    for (let j = 0; j < n - iEnd - 1; j++) {
      let best = null;
      offs.forEach((_, k) => {
        const v = rv[j * offs.length + k];
        if (v && (!best || v.z < best[0])) best = [v.z, q[j * offs.length + k]];
      });
      zs.push(best ? best[0] : zs[zs.length - 1]);
      widths.push(null); areas.push(null);
      pos.push(best ? best[1] : q[j * offs.length + 2]);
    }
  }
  // the throat: the narrowest closed section at the sea end of the inlet (up to 1 km past the
  // entrance mark), not some creek on the way
  const closed = [];
  for (let i = 0; i < Math.min(n, iEnt + 41); i++) if (widths[i] && areas[i] > 0) closed.push(i);
  let it, s0, xs, iPick = 0, throatAz = heads[0];
  const back = closed.length ? null : await throatInland(lat, lon, heads[0], latHalf);
  if (closed.length) {
    const sLast = Math.max(...closed) * ALONG_STEP;
    const cand = closed.filter((i) => i * ALONG_STEP >= sLast - 1500);
    it = cand.reduce((a, b) => ((widths[b] < widths[a] || (widths[b] === widths[a] && b > a)) ? b : a));
    s0 = it * ALONG_STEP; throatAz = heads[it];
    xs = pts.map((_, i) => i * ALONG_STEP - s0);
  } else if (back) {
    // the point is already past the throat (tapped between the jetties, say, which the survey
    // shows under water): it was found looking back inland from the point
    const m = back.zs.length;
    zs = back.zs.concat(zs); pos = back.pos.concat(pos);
    widths.unshift(...back.widths); areas.unshift(...back.areas);
    it = back.ib; iPick = m;
    s0 = -(m - back.ib) * ALONG_STEP;            // the throat lies this far inland of the point
    xs = [];
    for (let j = 0; j < m; j++) xs.push((j - m) * ALONG_STEP - s0);
    for (let i = 0; i < n; i++) xs.push(i * ALONG_STEP - s0);
  } else {
    // no banks either way: the entrance itself, as wide as the water there
    it = iEnt;
    widths[it] = acrEnt;
    areas[it] = 0.6 * acrEnt * Math.max(-zs[it], 1);
    s0 = it * ALONG_STEP; throatAz = heads[it];
    xs = pts.map((_, i) => i * ALONG_STEP - s0);
  }
  // on out to sea past the marker, straight, where the forecast's waves are started
  const [e, nn] = pts[n - 1];
  const [ux, uy] = unit(outAz);
  const ext = [];
  for (let d = 100; d <= EXT_PAST_MARK; d += 100) ext.push([e + ux * d, nn + uy * d]);
  const ev = await bathy.sample(ext.map(([a, b]) => ll(offset(lat, lon, a, b))));
  const xMk = xs[xs.length - 1];
  ext.forEach(([a, b], k) => {
    if (ev[k]) {
      xs.push(xMk + 100 * (k + 1));
      zs.push(ev[k].z); widths.push(null); areas.push(null);
      pos.push(offset(lat, lon, a, b));
    }
  });
  const [tlat, tlon] = pos[it];
  let seaward = heading(toLocal(lat, lon, tlat, tlon), toLocal(lat, lon, mk.lat, mk.lon));
  if (sMk - s0 < 200) seaward = outAz;
  return finish(xs, zs, widths, areas, pos, it, iPick, sMk - s0, mk, Math.round(((seaward % 360) + 360) % 360 * 10) / 10,
    throatAz, latHalf, [lat, lon], false, progress);
}

// The throat when the point is already seaward of it: cross-sections straight back inland from
// the point (az is the way out to sea there) for `reach` m, and the narrowest closed one within
// 1.5 km of the most seaward closed one. Inland first, ending next to the point; or null.
async function throatInland(lat, lon, az, latHalf, reach = 4000) {
  const [ux, uy] = unit(az);
  const m = Math.trunc(reach / ALONG_STEP);
  const pts = [];
  for (let j = 0; j < m; j++) pts.push([-ux * (m - j) * ALONG_STEP, -uy * (m - j) * ALONG_STEP]);
  const sec = await sections(lat, lon, pts, pts.map(() => az), latHalf, m - 1);
  const closed = [];
  for (let j = 0; j < m; j++) if (sec.widths[j] && sec.areas[j] > 0) closed.push(j);
  if (!closed.length) return null;
  const first = Math.max(...closed);
  const cand = closed.filter((j) => (first - j) * ALONG_STEP <= 1500);
  const ib = cand.reduce((a, b) => ((sec.widths[b] < sec.widths[a] || (sec.widths[b] === sec.widths[a] && b > a)) ? b : a));
  return { ...sec, ib };
}

async function straightInlet(lat, lon, seawardAz, coarse, progress) {
  progress("Finding the inlet's channel…");
  // Cut a line through the point at each bearing; the narrowest runs straight across the
  // channel, which runs at right angles to it. Fine spacing so thin jetties are not stepped over.
  let [half, st] = coarse ? [6000, 150] : [600, 10];
  let acr;
  if (seawardAz == null) {
    const azs = [];
    for (let d = 0; d < 18; d++) azs.push(d * 10);
    let res = await cuts(lat, lon, azs, half, st);
    if (!res.some(([, c]) => c) && !coarse) {
      [half, st] = [4000, 80];                      // a wide river mouth
      res = await cuts(lat, lon, azs, half, st);
    }
    const widths0 = new Map();
    azs.forEach((a, i) => { if (res[i][1]) widths0.set(a, res[i][0]); });
    if (!widths0.size) throw new Error(NOT_INLET);
    let a0 = null;
    for (const [a, w] of widths0) if (a0 === null || w < widths0.get(a0)) a0 = a;
    const fine = [-7.5, -5, -2.5, 2.5, 5, 7.5].map((d) => a0 + d);
    const fr = await cuts(lat, lon, fine, half, st);
    fine.forEach((f, i) => { if (fr[i][1]) widths0.set(f, fr[i][0]); });
    const near = [...widths0.keys()].filter((x) => Math.abs(x - a0) <= 7.5);
    const best = Math.min(...near.map((x) => widths0.get(x)));
    // equal widths: take the middle of the run of bearings that give it
    const ties = near.filter((x) => widths0.get(x) === best).sort((a, b) => a - b);
    const acrossAz = ties[Math.trunc(ties.length / 2)];
    acr = best;
    const axis = (acrossAz + 90) % 360;
    // which end is the sea: deeper water 3-12 km out along that end
    const score = [];
    for (const c of [axis, (axis + 180) % 360]) {
      const pp = [];
      for (const da of [-30, -20, -10, 0, 10, 20, 30]) for (const d of [3000, 5000, 8000, 12000]) pp.push(ll(ray(lat, lon, c + da, d)));
      const vv = await bathy.sample(pp);
      score.push(vv.reduce((s, v) => s + (v ? Math.max(-v.z, 0) : 0), 0) / pp.length);
    }
    seawardAz = score[0] >= score[1] ? axis : (axis + 180) % 360;
  } else {
    acr = await across(lat, lon, seawardAz, coarse);
  }
  seawardAz = Math.round((((seawardAz % 360) + 360) % 360) * 10) / 10;

  progress('Reading the channel and the bar…');
  const latHalf = Math.max(LAT_HALF, Math.min(4000, 0.8 * acr));
  const [ax, ay] = unit(seawardAz);
  const stations = [];
  for (let i = 0; i <= Math.trunc((INLAND + 1000 + SEAWARD) / ALONG_STEP); i++) stations.push(-INLAND - 1000 + i * ALONG_STEP);
  let iPick = 0;
  stations.forEach((s, i) => { if (Math.abs(s) < Math.abs(stations[iPick])) iPick = i; });
  const pts = stations.map((s) => [ax * s, ay * s]);
  const sec = await sections(lat, lon, pts, pts.map(() => seawardAz), latHalf, iPick);
  const { zs, widths, areas, pos } = sec;
  // the throat: the narrowest closed cross-section within 500 m of the pick
  const cand = stations.map((_, i) => i).filter((i) => Math.abs(stations[i]) <= 500 && widths[i] && areas[i] > 0);
  if (!cand.length) throw new Error(NOT_INLET);
  const it = cand.reduce((a, b) => ((widths[b] < widths[a] ||
    (widths[b] === widths[a] && Math.abs(stations[b]) < Math.abs(stations[a]))) ? b : a));
  const s0 = stations[it];
  const xs = stations.map((sx) => sx - s0);
  const [tlat, tlon] = pos[it];
  // the axis on out to sea beyond the cross-sections
  const last = xs[xs.length - 1];
  const ext = [];
  for (let k = 0; k < Math.trunc((FAR - last) / 100); k++) ext.push(last + 100 * (k + 1));
  const ep = ext.map((x) => offset(tlat, tlon, ax * x, ay * x));
  const ev = await bathy.sample(ep.map(ll));
  ext.forEach((x, k) => {
    if (ev[k]) { xs.push(x); zs.push(ev[k].z); widths.push(null); areas.push(null); pos.push(ep[k]); }
  });
  return finish(xs, zs, widths, areas, pos, it, iPick, 4000, null, seawardAz, seawardAz, latHalf,
    [lat, lon], coarse, progress);
}

// Bar, fetch and the smallest section, then the inlet, from the pick out to sea.
async function finish(xs, zs, widths, areas, pos, it, iPick, barTo, mk, seawardAz, throatAz,
  latHalf, pick, coarse, progress) {
  const [tlat, tlon] = pos[it];
  // the bar: the shallowest point of the channel between the throat and the outer marker (or
  // 4 km out): the controlling depth for a boat crossing
  let bx = 0, bz = zs[it], found = false;
  xs.forEach((x, i) => {
    if (x > 0 && x <= barTo && (!found || zs[i] > bz || (zs[i] === bz && x < bx))) { bx = x; bz = zs[i]; found = true; }
  });

  progress('Measuring the fetch over the inland water…');
  const fetch = {};
  const fstep = 150, fn = 100;
  const q = [];
  for (let d = 0; d < 36; d++) for (let k = 0; k < fn; k++) q.push(ll(ray(tlat, tlon, d * 10, (k + 1) * fstep)));
  const fv = await bathy.sample(q);
  for (let j = 0; j < 36; j++) {
    const d = j * 10;
    if (Math.abs((((d - throatAz + 180) % 360) + 360) % 360 - 180) <= 90) continue;   // wind from the sea side
    const depth = [];
    let dist = 0;
    for (let k = 0; k < fn; k++) {
      const v = fv[j * fn + k];
      if (!wet(zOf(v))) break;
      depth.push(-v.z);
      dist = (k + 1) * fstep;
    }
    fetch[d] = [dist, depth.length ? depth.reduce((a, b) => a + b, 0) / depth.length : 1];
  }
  const note = coarse ? "The seabed data here is too coarse (about 450 m cells) to show an inlet's channel or bar; the inlet forecast is only a very rough guide." : '';
  // the smallest closed cross-section within 1 km: where the current runs fastest
  let im = it;
  const near = xs.map((_, i) => i).filter((i) => Math.abs(xs[i]) <= 1000 && widths[i] && areas[i] && areas[i] > 0);
  if (near.length) im = near.reduce((a, b) => (areas[b] < areas[a] ? b : a));
  const k = iPick;
  return {
    lat: tlat, lon: tlon, seawardAz, width: widths[it], area: areas[it], depth: -zs[it],
    xs: xs.slice(k), zs: zs.slice(k), widths: widths.slice(k), areas: areas.slice(k),
    barX: bx, barZ: bz, fetch, openW: 2 * latHalf, areaMin: areas[im], widthMin: widths[im], note,
    path: pos.slice(k), pick, pickX: xs[k], marker: mk, markerX: mk ? barTo : null, endX: null,
  };
}

// ------------------------------------------------------------ tidal current
function lerp(seq, t) {
  t = Math.max(0, Math.min(seq.length - 1, t));
  const i = Math.trunc(t);
  if (i >= seq.length - 1) return seq[seq.length - 1];
  return seq[i] + (seq[i + 1] - seq[i]) * (t - i);
}

// Current at the throat for each hour (m/s, + = flood, landward), from the sea level each hour:
// it follows the rate of rise and fall, lagMin minutes late, scaled so the average strongest
// flood and ebb in the series equals peakMs.
export function throatCurrents(levels, peakMs, lagMin) {
  const n = levels.length;
  if (n < 3) return new Array(n).fill(0);
  const rate = levels.map((_, i) => {
    const a = Math.max(0, i - 1), b = Math.min(n - 1, i + 1);
    return (levels[b] - levels[a]) / (b - a);
  });
  // strongest rate in each rise and fall, ignoring part-cycles at the ends
  const peaks = [];
  let cur = 0, sign = 0, started = false;
  for (const r of rate) {
    const sg = r > 0 ? 1 : r < 0 ? -1 : 0;
    if (sg && sign && sg !== sign) {
      if (started) peaks.push(cur);
      started = true; cur = 0;
    }
    if (sg) sign = sg;
    cur = Math.max(cur, Math.abs(r));
  }
  const ref = peaks.length ? peaks.reduce((a, b) => a + b, 0) / peaks.length : Math.max(...rate.map(Math.abs));
  if (ref <= 1e-6) return new Array(n).fill(0);
  const lag = lagMin / 60;
  return levels.map((_, i) => Math.max(-2 * peakMs, Math.min(2 * peakMs, peakMs * lerp(rate, i - lag) / ref)));
}

// Current (m/s, + = flood) at each thalweg station, for sea level wl. v0 is the current where
// the channel's cross-section is smallest; elsewhere the same flow through a bigger section
// runs slower. Seaward: the ebb's plane jet, or the flood drawn in from all round.
export function channelCurrent(inlet, v0, wl) {
  const w0 = Math.max(inlet.width, 20);
  const amin = inlet.areaMin || inlet.area;
  const a0 = amin + (inlet.widthMin || inlet.width) * wl;
  const q = v0 * Math.max(a0, 1);
  const vTh = Math.abs(q) / Math.max(inlet.area + inlet.width * wl, 1);    // leaving the throat
  return inlet.xs.map((xi, i) => {
    const w = inlet.widths[i], a = inlet.areas[i];
    const aHere = a == null ? null : a + (w ? w : inlet.openW) * wl;
    const cont = aHere && aHere > 1 ? Math.abs(q) / aHere : 0;
    let v;
    if (xi <= 0) v = aHere ? Math.min(cont, 1.3 * Math.abs(v0)) : 0;
    else if (v0 < 0) {
      const jet = vTh * (xi <= 5.2 * w0 ? 1 : 2.28 * Math.sqrt(w0 / xi));
      v = Math.min(Math.max(cont, jet), 1.3 * Math.abs(v0));
    } else {
      const sink = vTh * Math.min(1, w0 / (Math.PI * xi));
      v = Math.min(Math.max(cont, sink), 1.3 * Math.abs(v0));
    }
    return v0 ? Math.sign(v0) * v : 0;
  });
}

// 'flood', 'ebb', 'slack before ebb', 'slack before flood' for the throat current.
export function stage(vPrev, v, vNext, slackMs = 0.13) {
  if (Math.abs(v) < slackMs) {
    const nxt = Math.abs(vNext) >= Math.abs(vPrev) ? vNext : -vPrev;
    return nxt < 0 ? 'slack before ebb' : 'slack before flood';
  }
  return v > 0 ? 'flood' : 'ebb';
}

// ------------------------------------------------------------ chop on inland water
// Fetch- and depth-limited wind waves (Shore Protection Manual 1984, shallow water): [Hs m,
// peak period s]. windMs is the 10 m wind; the SPM adjusted wind speed is used.
export function fetchWaves(windMs, fetchM, depthM) {
  if (windMs < 0.5 || fetchM < 10) return [0, 0];
  const ua = 0.71 * windMs ** 1.23;
  const g = 9.81;
  const d = Math.max(depthM, 0.5);
  const a = Math.tanh(0.530 * (g * d / ua ** 2) ** 0.75);
  const b = Math.tanh(0.833 * (g * d / ua ** 2) ** 0.375);
  const H = ua ** 2 / g * 0.283 * a * Math.tanh(0.00565 * (g * fetchM / ua ** 2) ** 0.5 / a);
  const T = ua / g * 7.54 * b * Math.tanh(0.0379 * (g * fetchM / ua ** 2) ** (1 / 3) / b);
  return [H, T];
}
