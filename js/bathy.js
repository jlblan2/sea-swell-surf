// Beach bathymetry from NOAA NCEI's merged elevation models (no key needed). Port of bathy.py.
// US coasts: CUDEM 1/9 arc-second (~3 m) topobathy that shows bars, troughs and rip channels.
// Elsewhere: ETOPO 2022 (~450 m), which does not, so the surf forecast is only a rough guide.
import { fetchJSON } from './net.js';
import { offset, unit } from './geo.js';

const SAMPLES_URL = 'https://gis.ngdc.noaa.gov/arcgis/rest/services/DEM_mosaics/DEM_all/ImageServer/getSamples';
const CHUNK = 1000;
const ONSHORE = 150;

// Elevations at [[lon, lat], ...]; points with no data come back as null.
export async function sample(lonlats) {
  const chunks = [];
  for (let i = 0; i < lonlats.length; i += CHUNK) chunks.push(lonlats.slice(i, i + CHUNK));
  // up to 4 requests at once: the server answers each in a few seconds
  const parts = new Array(chunks.length);
  let next = 0;
  async function worker() {
    while (next < chunks.length) {
      const c = next++;
      parts[c] = await sampleChunk(chunks[c]);
    }
  }
  await Promise.all(Array.from({ length: Math.min(4, chunks.length) }, worker));
  return parts.flat();
}

async function sampleChunk(chunk) {
  const out = [];
  {
    const geom = { points: chunk.map(([a, b]) => [+a.toFixed(7), +b.toFixed(7)]), spatialReference: { wkid: 4326 } };
    const { data } = await fetchJSON(SAMPLES_URL, {
      geometry: JSON.stringify(geom), geometryType: 'esriGeometryMultipoint',
      returnFirstValueOnly: 'true', outFields: 'Name,CellsizeArcseconds', f: 'json',
    }, { post: true, ttl: 180 * 86400, timeout: 60 });
    if (!data.samples) throw new Error('NOAA elevation service: ' + JSON.stringify(data.error || data).slice(0, 200));
    const got = new Map(data.samples.map((s) => [s.locationId, s]));
    for (let j = 0; j < chunk.length; j++) {
      const s = got.get(j);
      const z = s ? parseFloat(s.value) : NaN;
      if (!s || !isFinite(z)) { out.push(null); continue; }
      const attrs = s.attributes || {};
      let cell = attrs.CellsizeArcseconds;
      if (cell == null) cell = s.resolution ? s.resolution * 3600 : 0.111;
      out.push({ z, source: attrs.Name || '?', cellM: parseFloat(cell) * 30.87 });
    }
  }
  return out;
}

export function describeSource(name, cellM) {
  name = name || '?';
  const m = /_(\d{4})v\d/.exec(name);
  let year = m ? m[1] : null;
  let kind;
  if (name.startsWith('ncei19') || name.startsWith('ncei13')) kind = 'NOAA CUDEM coastal topobathy';
  else if (name.startsWith('ETOPO')) { kind = 'ETOPO 2022 global relief'; year = year || '2022'; }
  else kind = name;
  return { text: `${kind}, ${Math.round(cellM)} m cells` + (year ? `, ${year}` : ''), year };
}

// Find the water's edge nearest (lat, lon) and the direction straight out to sea.
export async function findShore(lat, lon, offshoreAz = null) {
  const first = (await sample([[lon, lat]]))[0];
  const cell = first ? first.cellM : 450;
  const coarse = cell > 60;
  const step = coarse ? 300 : 25;
  let cross = [], z = null, n = 0, half = 0;
  for (half of [20, 40]) {
    n = 2 * half + 1;
    const grid = [];
    for (let j = 0; j < n; j++) {
      for (let i = 0; i < n; i++) {
        const [la, lo] = offset(lat, lon, (i - half) * step, (j - half) * step);
        grid.push([lo, la]);
      }
    }
    const vals = await sample(grid);
    z = [];
    for (let j = 0; j < n; j++) {
      const row = [];
      for (let i = 0; i < n; i++) { const v = vals[j * n + i]; row.push(v ? v.z : null); }
      z.push(row);
    }
    cross = [];
    for (let j = 0; j < n; j++) {
      for (let i = 0; i < n; i++) {
        for (const [di, dj] of [[1, 0], [0, 1]]) {
          const i2 = i + di, j2 = j + dj;
          if (i2 >= n || j2 >= n) continue;
          const a = z[j][i], b = z[j2][i2];
          if (a == null || b == null || (a > 0) === (b > 0) || a === b) continue;
          const f = a / (a - b);
          cross.push([((i + f * di) - half) * step, ((j + f * dj) - half) * step]);
        }
      }
    }
    if (cross.length) break;
  }
  if (!cross.length) throw new Error('No shoreline found near this point. Pick a spot right on the beach.');

  const [sx, sy] = cross.reduce((a, b) => (b[0] ** 2 + b[1] ** 2 < a[0] ** 2 + a[1] ** 2 ? b : a));
  const near = cross.filter((c) => (c[0] - sx) ** 2 + (c[1] - sy) ** 2 <= (8 * step) ** 2);
  const mx = near.reduce((a, c) => a + c[0], 0) / near.length;
  const my = near.reduce((a, c) => a + c[1], 0) / near.length;
  let sxx = 0, syy = 0, sxy = 0;
  for (const c of near) { sxx += (c[0] - mx) ** 2; syy += (c[1] - my) ** 2; sxy += (c[0] - mx) * (c[1] - my); }
  const ang = 0.5 * Math.atan2(2 * sxy, sxx - syy);
  const alongAz = (((90 - ang * 180 / Math.PI) % 360) + 360) % 360;
  if (offshoreAz == null) {
    let best = null;
    for (const cand of [(alongAz + 90) % 360, (alongAz + 270) % 360]) {
      const [ux, uy] = unit(cand);
      const depth = [];
      for (let j = 0; j < n; j++) {
        for (let i = 0; i < n; i++) {
          if (z[j][i] == null) continue;
          const px = (i - half) * step - sx, py = (j - half) * step - sy;
          const d = px * ux + py * uy;
          if (2 * step < d && d < 12 * step && Math.abs(px * uy - py * ux) < 6 * step) depth.push(z[j][i]);
        }
      }
      const mean = depth.length ? depth.reduce((a, b) => a + b, 0) / depth.length : 0;
      if (best === null || mean < best[1]) best = [cand, mean];
    }
    offshoreAz = best[0];
  }
  const [slat, slon] = offset(lat, lon, sx, sy);
  const centre = (await sample([[slon, slat]]))[0] || first;
  const { text, year } = describeSource(centre ? centre.source : '?', centre ? centre.cellM : cell);
  const note = coarse
    ? `Bathymetry here is coarse (about ${Math.round(cell)} m cells). Sandbars, troughs and rip ` +
      'channels are not resolved, so break lines and breaker type are only a rough guide.'
    : '';
  return { lat: slat, lon: slon, offshoreAz: Math.round(offshoreAz * 10) / 10, cellM: cell, source: text, year, coarse, note };
}

function stations(coarse, length) {
  const xs = [];
  if (coarse) {
    for (let x = -900; x <= length; x += 150) xs.push(x);
  } else {
    for (let x = -ONSHORE; x < 1500; x += 4) xs.push(x);
    for (let x = 1500; x < 4000; x += 20) xs.push(x);
    for (let x = 4000; x <= length; x += 100) xs.push(x);
  }
  return xs.filter((x) => x <= length);
}

// Cross-shore profiles at each alongshore offset, out to `length` metres.
export async function transects(shore, offsets = [-400, -200, 0, 200, 400], length = 12000) {
  const [ox, oy] = unit(shore.offshoreAz);
  const [ax, ay] = unit(shore.offshoreAz + 90);
  const xs = stations(shore.coarse, length);
  const pts = [];
  for (const off of offsets) {
    for (const x of xs) {
      const [la, lo] = offset(shore.lat, shore.lon, off * ax + x * ox, off * ay + x * oy);
      pts.push([lo, la]);
    }
  }
  const vals = await sample(pts);
  const out = [];
  offsets.forEach((off, k) => {
    const seg = vals.slice(k * xs.length, (k + 1) * xs.length);
    let px = [], pz = [];
    xs.forEach((x, i) => { if (seg[i]) { px.push(x); pz.push(seg[i].z); } });
    if (px.length < 10) return;
    let shift = 0, best = null;
    for (let i = 0; i < px.length - 1; i++) {
      if ((pz[i] >= 0) !== (pz[i + 1] >= 0)) {
        const xc = px[i] + (px[i + 1] - px[i]) * pz[i] / (pz[i] - pz[i + 1]);
        if (best === null || Math.abs(xc) < Math.abs(best)) best = xc;
      }
    }
    if (best !== null && Math.abs(best) < 400) shift = best;
    px = px.map((x) => x - shift);
    if (shore.coarse) [px, pz] = resample(px, pz);
    const [lat0, lon0] = offset(shore.lat, shore.lon, off * ax + shift * ox, off * ay + shift * oy);
    const t = { offsetM: off, lat: lat0, lon: lon0, xs: px, zs: pz };
    [t.endLat, t.endLon] = offset(lat0, lon0, px[px.length - 1] * ox, px[px.length - 1] * oy);
    out.push(t);
  });
  return out;
}

function resample(px, pz) {
  const xs = [];
  for (let x = -ONSHORE; x < 3000; x += 5) xs.push(x);
  for (let x = 3000; x <= Math.floor(px[px.length - 1]); x += 50) xs.push(x);
  const ox = [], oz = [];
  let j = 0;
  for (const x of xs) {
    if (x < px[0] || x > px[px.length - 1]) continue;
    while (j < px.length - 2 && px[j + 1] < x) j++;
    const x0 = px[j], x1 = px[j + 1], z0 = pz[j], z1 = pz[j + 1];
    ox.push(x);
    oz.push(x1 > x0 ? z0 + (z1 - z0) * (x - x0) / (x1 - x0) : z0);
  }
  return [ox, oz];
}

// Index of the last profile point to use: where the bottom first reaches `depth` m offshore.
export function trimOffshore(t, depth) {
  for (let i = 0; i < t.xs.length; i++) if (t.xs[i] > 0 && -t.zs[i] >= depth) return i;
  return t.xs.length - 1;
}
