// Ties it together: beach + profiles + offshore forecast -> nearshore surf hour by hour.
import * as bathy from './bathy.js';
import * as marine from './marine.js';
import { offset, toLocal, unit, compass } from './geo.js';
import { combine, runProfile } from './surfmodel.js';

const SEA_POINT_M = 6000;
const MAX_START_DEPTH = 40.0;

export async function loadBeach(lat, lon, offshoreAz = null, progress = () => {}, days = 7) {
  progress('Finding the beach and the direction out to sea…');
  const shore = await bathy.findShore(lat, lon, offshoreAz);
  progress('Downloading the seabed profiles…');
  const trs = await bathy.transects(shore);
  if (!trs.length) throw new Error('No bathymetry along this beach.');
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
    `${compass(Math.atan2(ex, ey) * 180 / Math.PI)} of the beach, ${Math.round(hModel)} m deep. ` + note).trim();
  const beach = { shore, transects: trs, forecast: fc, hModel, cellNote: note };
  const start = Math.min(hModel, MAX_START_DEPTH);
  beach.trims = trs.map((t) => bathy.trimOffshore(t, start));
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

// All hours, yielding to the browser now and then so the page stays responsive.
export async function runAll(beach, progress = () => {}) {
  const hours = [];
  const n = beach.forecast.times.length;
  for (let i = 0; i < n; i++) {
    hours.push(runHour(beach, i));
    if (i % 12 === 0) {
      progress(i / n);
      await new Promise((r) => setTimeout(r, 0));
    }
  }
  return hours;
}
