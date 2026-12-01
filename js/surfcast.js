// Ties it together: beach (or inlet) + profiles + offshore forecast -> nearshore surf hour by
// hour. Port of surfcast.py.
import * as bathy from './bathy.js';
import * as marine from './marine.js';
import * as es from './estuary.js';
import { offset, toLocal, unit, compass } from './geo.js';
import { combine, runProfile, runChannel } from './surfmodel.js';

const SEA_POINT_M = 6000;
const MAX_START_DEPTH = 40.0;

// An inlet as a shore (its throat, facing down the channel to sea) and one transect (the
// channel's deepest line from the picked point out to sea, x seaward of the throat).
async function loadInlet(lat, lon, seawardAz, progress) {
  const first = (await bathy.sample([[lon, lat]]))[0];
  const cell = first ? first.cellM : 450;
  const coarse = cell > 60;
  const inlet = await es.findInlet(lat, lon, seawardAz, coarse, progress);
  const centre = (await bathy.sample([[inlet.lon, inlet.lat]]))[0] || first;
  const src = bathy.describeSource(centre ? centre.source : '?', centre ? centre.cellM : cell);
  const shore = { lat: inlet.lat, lon: inlet.lon, offshoreAz: inlet.seawardAz, cellM: cell,
    source: src.text, year: src.year, coarse, note: inlet.note };
  const t = { offsetM: 0, lat: inlet.lat, lon: inlet.lon, xs: inlet.xs.slice(), zs: inlet.zs.slice() };
  [t.endLat, t.endLon] = inlet.path[inlet.path.length - 1];
  return [shore, [t], inlet];
}

export async function loadBeach(lat, lon, offshoreAz = null, progress = () => {}, days = 7, kind = 'beach') {
  let shore, trs, inlet = null;
  if (kind === 'estuary') {
    [shore, trs, inlet] = await loadInlet(lat, lon, offshoreAz, progress);
  } else {
    progress('Finding the beach and the direction out to sea…');
    shore = await bathy.findShore(lat, lon, offshoreAz);
    progress('Downloading the seabed profiles…');
    trs = await bathy.transects(shore);
    if (!trs.length) throw new Error('No bathymetry along this beach.');
  }
  progress('Downloading the sea, swell and wind forecast…');
  const [ux, uy] = unit(shore.offshoreAz);
  const [slat, slon] = offset(shore.lat, shore.lon, ux * SEA_POINT_M, uy * SEA_POINT_M);
  const fc = await marine.getForecast(slat, slon, shore.lat, shore.lon, days);
  const cell = (await bathy.sample([[fc.cellLon, fc.cellLat]]))[0];
  let note = '', hModel;
  if (!cell || cell.z > -2) { hModel = 30; note = "The wave model's grid cell has no depth here; assumed 30 m."; }
  else hModel = -cell.z;
  const [ex, ey] = toLocal(shore.lat, shore.lon, fc.cellLat, fc.cellLon);
  const dist = Math.hypot(ex, ey);
  note = (`Offshore sea from the wave model cell ${(dist / 1852).toFixed(1)} NM ` +
    `${compass(Math.atan2(ex, ey) * 180 / Math.PI)} of the ${inlet ? 'inlet' : 'beach'}, ${Math.round(hModel)} m deep. ` + note).trim();
  const beach = { shore, transects: trs, forecast: fc, hModel, cellNote: note, kind, inlet, v0: [] };
  const start = Math.min(hModel, MAX_START_DEPTH);
  beach.trims = inlet ? [inletTrim(inlet, start)] : trs.map((t) => bathy.trimOffshore(t, start));
  // The weather and ocean around the beach (map colours only) come in the background: the
  // forecast is usable without them, and these large requests can be slow.
  beach.grids = {};
  beach.gridsLoading = { weather: true, ocean: true };
  beach.gridsReady = Promise.all([
    marine.getWeatherGrids(shore.lat, shore.lon, fc.times, days)
      .then((g) => { Object.assign(beach.grids, g); beach.gridsLoading.weather = false; }),
    marine.getOceanGrids(shore.lat, shore.lon, fc.times, days)
      .then((g) => { Object.assign(beach.grids, g); beach.gridsLoading.ocean = false; }),
  ]);
  return beach;
}

// Where the inlet's waves are started offshore, and set inlet.endX, the seaward end of the
// forecast. With an outer marker the forecast runs from the marker; the waves are started
// 600 m past it, so the edge of the ebb jet (tapered over the outer 600 m) lies outside the
// crossing. Otherwise: at least 1 km past the bar, where the water is `start` deep or twice as
// deep as on the bar (not the first deep spot: inlets often have a scour hole inside the bar).
export function inletTrim(inlet, start) {
  if (inlet.markerX != null) {
    inlet.endX = inlet.markerX;
    const i = inlet.xs.findIndex((x) => x >= inlet.markerX + 600);
    return i >= 0 ? i : inlet.xs.length - 1;
  }
  const lim = Math.min(start, Math.max(2 * -inlet.barZ, 4));
  let n = inlet.xs.findIndex((x, i) => x > inlet.barX + 1000 && -inlet.zs[i] >= lim);
  if (n < 0) n = inlet.xs.length - 1;
  inlet.endX = inlet.xs[n];
  return n;
}

export function trainsAt(fc, i) {
  const out = [];
  for (const [name, pre] of [['Primary swell', 'swell_wave'], ['Secondary swell', 'secondary_swell_wave'], ['Wind waves', 'wind_wave']]) {
    const h = fc.get(pre + '_height', i), p = fc.get(pre + '_period', i), d = fc.get(pre + '_direction', i);
    if (h != null && p != null && d != null && h > 0) out.push({ name, height: h, period: p, fromDir: d });
  }
  if (!out.length) {
    const h = fc.get('wave_height', i), p = fc.get('wave_period', i), d = fc.get('wave_direction', i);
    if (h != null && p != null && d != null) out.push({ name: 'Total sea', height: h, period: p, fromDir: d });
  }
  return out;
}

export function runHour(beach, i, tideOffset = 0) {
  const fc = beach.forecast;
  const wl = (fc.get('sea_level_height_msl', i) || 0) + tideOffset;
  const trains = trainsAt(fc, i);
  if (beach.inlet) return runInletHour(beach, i, wl, trains);
  const incs = [], results = [];
  beach.transects.forEach((t, j) => {
    const n = beach.trims[j];
    const xs = t.xs.slice(0, n + 1), zs = t.zs.slice(0, n + 1);
    const hStart = Math.max(wl - zs[zs.length - 1], 1.0);
    const inc = combine(trains, beach.shore.offshoreAz, Math.max(beach.hModel, hStart), hStart);
    incs.push(inc);
    results.push(inc.hs > 0.02 ? runProfile(xs, zs, wl, inc) : null);
  });
  return { i, time: fc.times[i], wl, trains, incs, results };
}

// One hour at an inlet: the waves along the channel on the tidal current, and the same sea at
// slack water for comparison.
function runInletHour(beach, i, wl, trains) {
  const inl = beach.inlet;
  const t = beach.transects[0], n = beach.trims[0];
  const xs = t.xs.slice(0, n + 1), zs = t.zs.slice(0, n + 1);
  const wid = inl.widths.slice(0, n + 1);
  const v0 = i < beach.v0.length ? beach.v0[i] : 0;
  const U = es.channelCurrent(inl, v0, wl).slice(0, n + 1);
  // the ebb jet fades out at its edge: taper the current over the outer 600 m so the waves
  // come onto it gradually instead of all in one step
  const xEnd = xs[xs.length - 1];
  xs.forEach((x, j) => { if (x > xEnd - 600) U[j] *= Math.max(0, (xEnd - x) / 600); });
  const hStart = Math.max(wl - zs[zs.length - 1], 1.0);
  const inc = combine(trains, beach.shore.offshoreAz, Math.max(beach.hModel, hStart), hStart);
  let res = null, base = null;
  if (inc.hs > 0.02) {
    res = runChannel(xs, zs, wl, inc, U, wid, null, inl.openW);
    base = runChannel(xs, zs, wl, inc, xs.map(() => 0), wid, null, inl.openW);
    clip(res, inl.endX);                  // the forecast runs from the outer marker in
    clip(base, inl.endX);
  }
  return { i, time: beach.forecast.times[i], wl, trains, incs: [inc], results: [res], v0, base: [base] };
}

// Drop what happens seaward of the forecast's outer end.
export function clip(r, endX) {
  if (!r || endX == null) return;
  r.lines = r.lines.filter((ln) => ln.xIn <= endX);
  if (r.setBreakX && r.setBreakX > endX) r.setBreakX = r.lines.length ? Math.max(...r.lines.map((l) => l.xOut)) : null;
  if (r.blockedX != null && r.blockedX > endX) r.blockedX = null;
}

// beach.v0: the estimated tidal current at the inlet's throat for every hour.
export function tidalCurrents(beach, peakKn = 2.0, lagMin = 60.0, tideOffset = 0) {
  const fc = beach.forecast;
  const levels = fc.times.map((_, i) => (fc.get('sea_level_height_msl', i) || 0) + tideOffset);
  beach.v0 = es.throatCurrents(levels, peakKn / 1.94384, lagMin);
}

// All hours, yielding to the browser now and then so the page stays responsive.
export async function runAll(beach, progress = () => {}, peakKn = 2.0, lagMin = 60.0) {
  const hours = [];
  const n = beach.forecast.times.length;
  if (beach.inlet) tidalCurrents(beach, peakKn, lagMin);
  for (let i = 0; i < n; i++) {
    hours.push(runHour(beach, i));
    if (i % 12 === 0) {
      progress(i / n);
      await new Promise((r) => setTimeout(r, 0));
    }
  }
  return hours;
}
