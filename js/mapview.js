// The satellite map (Leaflet + Esri World Imagery) with a canvas on top for the profiles,
// wind barb, swell arrows, longshore current and the colour layers. Port of the Windows
// app's MapView drawing.
import { offset, unit, compass } from './geo.js';
import * as gd from './guidance.js';

const IMAGERY = 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}';
const RAD = Math.PI / 180;

export const HS_BANDS = [[0.3, '#2b6cff', '<1', '<0.3'], [0.6, '#22c3e6', '1-2', '0.3-0.6'],
  [0.9, '#3fd17a', '2-3', '0.6-0.9'], [1.2, '#e7e23a', '3-4', '0.9-1.2'], [1.8, '#ff9f2e', '4-6', '1.2-1.8'],
  [2.4, '#ff4b3a', '6-8', '1.8-2.4'], [1e9, '#d63cff', '8+', '2.4+']];
const WIND_BANDS = [[5, '#4aa3ff', '<5'], [10, '#36d1c4', '5-10'], [15, '#6bdc4a', '10-15'], [20, '#f2e13b', '15-20'],
  [25, '#ff9f2e', '20-25'], [34, '#ff4b3a', '25-34'], [1e9, '#d63cff', '34+']];
const CUR_BANDS = [[0.25, '#2b6cff', '<.25'], [0.5, '#22c3e6', '.25-.5'], [1, '#3fd17a', '.5-1'], [1.5, '#e7e23a', '1-1.5'],
  [2, '#ff9f2e', '1.5-2'], [3, '#ff4b3a', '2-3'], [1e9, '#d63cff', '3+']];
const SST_BANDS = [[10, '#7a4dff', '<50', '<10'], [12.8, '#2b6cff', '50-55', '10-13'], [15.6, '#22c3e6', '55-60', '13-16'],
  [18.3, '#3fd17a', '60-65', '16-18'], [21.1, '#b5e03a', '65-70', '18-21'], [23.9, '#f2e13b', '70-75', '21-24'],
  [26.7, '#ff9f2e', '75-80', '24-27'], [1e9, '#ff4b3a', '80+', '27+']];
export const TIDE_BANDS = [[-1.219, '#8a4a1c', '<-4', '<-1.2'], [-0.914, '#c26a2a', '-3.5', '-1.05'], [-0.61, '#e39a4a', '-2.5', '-0.75'],
  [-0.305, '#f2c46d', '-1.5', '-0.45'], [0, '#f5ec9a', '-0.5', '-0.15'], [0.305, '#bfeaf5', '+0.5', '+0.15'],
  [0.61, '#6cc6f0', '+1.5', '+0.45'], [0.914, '#3b8ff0', '+2.5', '+0.75'], [1.219, '#2b55d6', '+3.5', '+1.05'], [1e9, '#5a2bd6', '>4', '>1.2']];
const PERIOD_BANDS = [[6, '#ff4b3a', '<6'], [8, '#ff9f2e', '6-8'], [10, '#f2e13b', '8-10'], [12, '#6bdc4a', '10-12'],
  [14, '#22c3e6', '12-14'], [16, '#2b6cff', '14-16'], [18, '#5a2bd6', '16-18'], [1e9, '#d63cff', '18+']];
const VIS_BANDS = [[0.5, '#ff4b3a', '<0.5', '<0.9'], [1, '#ff9f2e', '0.5-1', '0.9-1.9'], [2, '#f2e13b', '1-2', '1.9-3.7'],
  [5, '#b5e03a', '2-5', '3.7-9'], [10, '#3fd17a', '5-10', '9-19'], [1e9, '#2b6cff', '10+', '19+']];
const RAIN_BANDS = [[0.5, '#9be7a0', '<.02', '<0.5'], [2, '#3fd17a', '.02-.08', '0.5-2'], [5, '#f2e13b', '.08-.2', '2-5'],
  [10, '#ff9f2e', '.2-.4', '5-10'], [25, '#ff4b3a', '.4-1', '10-25'], [1e9, '#d63cff', '1+', '25+']];
const CLOUD_BANDS = [[30, '#e8f1fb', '10-30'], [60, '#c3cfdd', '30-60'], [90, '#97a4b6', '60-90'], [1e9, '#6a7689', '90+']];
const AIR_BANDS = [[0, '#b07cff', '<32', '<0'], [4.4, '#7a4dff', '32-40', '0-4'], [10, '#2b6cff', '40-50', '4-10'],
  [15.6, '#22c3e6', '50-60', '10-16'], [21.1, '#3fd17a', '60-70', '16-21'], [26.7, '#f2e13b', '70-80', '21-27'],
  [32.2, '#ff9f2e', '80-90', '27-32'], [1e9, '#ff4b3a', '90+', '32+']];
const SWELL_COLOURS = ['#3fd0ff', '#9dff6b'];
export const LAYERS = ['Wave heights', 'Sea height', 'Swell height', 'Wind wave height', 'Wave period', 'Wind speed', 'Visibility',
  'Precipitation', 'Cloud cover', 'Air temperature', 'Current speed', 'Water temperature', 'Tide height', 'None'];

const band = (bands, v) => { for (const b of bands) if (v < b[0]) return b[1]; return bands[bands.length - 1][1]; };

function interp(pts, x) {
  if (!pts.length || x < pts[0][0] || x > pts[pts.length - 1][0]) return null;
  let lo = 0, hi = pts.length - 1;
  while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (pts[mid][0] <= x) lo = mid; else hi = mid; }
  const [x0, v0] = pts[lo], [x1, v1] = pts[hi];
  return x1 === x0 ? v0 : v0 + (v1 - v0) * (x - x0) / (x1 - x0);
}

export class MapView {
  constructor(el, onPick) {
    this.map = L.map(el, { zoomControl: true, attributionControl: true, tap: true }).setView([29.03, -80.89], 15);
    L.tileLayer(IMAGERY, { maxZoom: 19, maxNativeZoom: 18, attribution: 'Imagery: Esri, Maxar, Earthstar Geographics' }).addTo(this.map);
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'overlay-canvas';
    el.appendChild(this.canvas);
    this.ctx = this.canvas.getContext('2d');
    this.layer = 'Wave heights';
    this.beach = null;
    this.wx = null;
    this.pending = false;
    const redraw = () => this.redraw();
    this.map.on('move zoom resize viewreset zoomanim', redraw);
    this.map.on('click', (e) => onPick(e.latlng.lat, e.latlng.lng));
    new ResizeObserver(() => { this.map.invalidateSize(); this.redraw(); }).observe(el);
  }

  centre(lat, lon, zoom) { this.map.setView([lat, lon], zoom || this.map.getZoom()); }
  setBeach(beach) { this.beach = beach; this.wx = null; this.redraw(); }
  setHour(wx) { this.wx = wx; this.redraw(); }
  setLayer(name) { this.layer = name; this.redraw(); }

  redraw() {
    if (this.pending) return;
    this.pending = true;
    requestAnimationFrame(() => { this.pending = false; this.draw(); });
  }

  px(lat, lon) { const p = this.map.latLngToContainerPoint([lat, lon]); return [p.x, p.y]; }
  ll(x, y) { const p = this.map.containerPointToLatLng([x, y]); return [p.lat, p.lng]; }
  mpp() {
    const c = this.map.getCenter();
    return 40075016.686 * Math.cos(c.lat * RAD) / 2 ** (this.map.getZoom() + 8);
  }
  vec(az) { return [Math.sin(az * RAD), -Math.cos(az * RAD)]; }   // screen x right, y down

  draw() {
    const size = this.map.getSize();
    const dpr = window.devicePixelRatio || 1;
    this.W = size.x; this.H = size.y;
    if (this.canvas.width !== Math.round(this.W * dpr) || this.canvas.height !== Math.round(this.H * dpr)) {
      this.canvas.width = Math.round(this.W * dpr); this.canvas.height = Math.round(this.H * dpr);
      this.canvas.style.width = this.W + 'px'; this.canvas.style.height = this.H + 'px';
    }
    const c = this.ctx;
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    c.clearRect(0, 0, this.W, this.H);
    const b = this.beach;
    if (!b) return;
    const wx = this.wx;
    if (wx) this.drawLayer(wx);
    if (b.inlet) {
      this.drawInlet(b.inlet);
      const [tx, ty] = this.px(b.shore.lat, b.shore.lon);
      if (wx) this.drawWx(wx, tx, ty);
      return;
    }
    // profiles
    const [ox, oy] = unit(b.shore.offshoreAz);
    b.transects.forEach((t, j) => {
      const reach = Math.min(t.xs[b.trims[j]], 1500);
      const s = this.px(...offset(t.lat, t.lon, -ox * 60, -oy * 60));
      const e = this.px(...offset(t.lat, t.lon, ox * reach, oy * reach));
      c.strokeStyle = t.offsetM === 0 ? '#ffd34d' : '#7fd3ff';
      c.lineWidth = t.offsetM === 0 ? 3 : 1.2;
      c.beginPath(); c.moveTo(...s); c.lineTo(...e); c.stroke();
    });
    const [bx, by] = this.px(b.shore.lat, b.shore.lon);
    c.fillStyle = '#e74c3c'; c.strokeStyle = '#fff'; c.lineWidth = 1.5;
    c.beginPath(); c.arc(bx, by, 6, 0, 2 * Math.PI); c.fill(); c.stroke();
    if (wx) this.drawWx(wx, bx, by);
  }

  // The channel from the picked point out to the outer marker, with the throat, the bar, the
  // marker and the picked point.
  drawInlet(inl) {
    const c = this.ctx;
    const way = inl.path.filter((_, i) => inl.xs[i] <= inl.endX + 1).map((p) => this.px(...p));
    for (const [col, w] of [['#000', 5], ['#ffd34d', 3]]) {
      c.strokeStyle = col; c.lineWidth = w; c.lineJoin = 'round';
      c.beginPath(); way.forEach((p, i) => (i ? c.lineTo(...p) : c.moveTo(...p))); c.stroke();
    }
    let ib = 0;
    inl.xs.forEach((x, i) => { if (Math.abs(x - inl.barX) < Math.abs(inl.xs[ib] - inl.barX)) ib = i; });
    const dots = [[inl.path[ib], '#ff9f2e', 'Bar'], [[inl.lat, inl.lon], '#e74c3c', 'Throat']];
    if (inl.marker) dots.push([[inl.marker.lat, inl.marker.lon], '#2ecc71', 'Outer marker']);
    if (Math.abs(inl.pickX) > 60) dots.push([inl.pick, '#ffffff', 'Your point']);
    for (const [ll, col, text] of dots) {
      const [x, y] = this.px(...ll);
      c.fillStyle = col; c.strokeStyle = col === '#ffffff' ? '#000' : '#fff'; c.lineWidth = 1.5;
      c.beginPath(); c.arc(x, y, 6, 0, 2 * Math.PI); c.fill(); c.stroke();
      c.font = 'bold 11px -apple-system, "Segoe UI", Roboto, sans-serif';
      c.textAlign = x > this.W - 90 ? 'right' : 'left'; c.textBaseline = 'middle';
      const tx = x + (c.textAlign === 'right' ? -9 : 9);
      const ty = text === 'Bar' ? y + 11 : y - 9;          // below its dot: the throat is close by
      c.lineWidth = 3; c.strokeStyle = '#000'; c.strokeText(text, tx, ty);
      c.fillStyle = '#fff'; c.fillText(text, tx, ty);
    }
  }

  // ---------------------------------------------------------------- colour layers
  drawLayer(wx) {
    const L = this.layer, g = this.beach.grids || {}, i = wx.i, us = wx.units === 'US';
    const loading = this.beach.gridsLoading || {};
    const az = this.beach.shore.offshoreAz;
    const legend = (title, bands, si = 3) => this.legend(title, bands.map((x) => [x[1], us ? x[2] : (x[si] || x[2])]));
    const waitW = () => this.note(loading.weather ? 'Downloading the weather around the beach…' : 'Not available here (or the forecast service is busy: try again later)');
    const waitO = () => this.note(loading.ocean ? 'Downloading the ocean around the beach…' : 'Not available here (or the forecast service is busy: try again later)');
    if (L === 'Wave heights') {
      this.strips(wx.hsRows, az, (v) => band(HS_BANDS, v), 0.05);
      legend(`Wave height (${us ? 'ft' : 'm'}), significant`, HS_BANDS);
    } else if (L === 'Sea height') {
      if (g.sea) this.cells(g.sea, i, (v) => band(HS_BANDS, v), (v) => (us ? `${(v * gd.FT).toFixed(1)} ft` : `${v.toFixed(1)} m`), true, false);
      this.strips(wx.seaRows, az, (v) => band(HS_BANDS, v), 0.02);
      if (!g.sea) waitO();
      legend(`Sea height offshore, swell and wind waves (${us ? 'ft' : 'm'})`, HS_BANDS);
    } else if (L === 'Swell height' || L === 'Wind wave height') {
      const grid = L === 'Swell height' ? g.swell : g.windwave;
      if (grid) this.cells(grid, i, (v) => band(HS_BANDS, v), (v) => (us ? `${(v * gd.FT).toFixed(1)} ft` : `${v.toFixed(1)} m`), true, false);
      this.strips(L === 'Swell height' ? wx.swellRows : wx.windwaveRows, az, (v) => band(HS_BANDS, v), 0.02);
      if (!grid) waitO();
      legend(`${L === 'Swell height' ? 'Primary swell' : 'Wind wave'} height offshore (${us ? 'ft' : 'm'})`, HS_BANDS);
    } else if (L === 'Wave period') {
      if (g.period) this.cells(g.period, i, (v) => band(PERIOD_BANDS, v), (v) => `${v.toFixed(1)} s`, true, false);
      this.strips(wx.periodRows, az, (v) => band(PERIOD_BANDS, v), 0.5);
      if (!g.period) waitO();
      legend('Wave period, mean (seconds)', PERIOD_BANDS);
    } else if (L === 'Current speed') {
      if (g.current) this.cells(g.current, i, (v) => band(CUR_BANDS, v), (v) => v.toFixed(1), true, true);
      this.strips(wx.curRows, az, (v) => band(CUR_BANDS, v), -1);
      if (!g.current) waitO();
      legend('Current speed (kn)', CUR_BANDS);
    } else if (L === 'Water temperature') {
      if (g.sst) this.cells(g.sst, i, (v) => band(SST_BANDS, v), (v) => (us ? `${gd.cToF(v).toFixed(0)}°` : `${v.toFixed(0)}°`));
      else waitO();
      legend(`Water temperature (°${us ? 'F' : 'C'})`, SST_BANDS);
    } else if (L === 'Tide height') {
      if (g.tide) this.cells(g.tide, i, (v) => band(TIDE_BANDS, v), (v) => (us ? `${v * gd.FT >= 0 ? '+' : ''}${(v * gd.FT).toFixed(1)}` : `${v >= 0 ? '+' : ''}${v.toFixed(2)}`));
      this.strips(wx.tideRows, az, (v) => band(TIDE_BANDS, v), -1e9);
      if (!g.tide) waitO();
      legend(`Tide height (${us ? 'ft' : 'm'} above mean sea level)`, TIDE_BANDS);
    } else if (L === 'Wind speed') {
      if (g.wind) this.smooth(g.wind, i, (v) => band(WIND_BANDS, v), (v) => v.toFixed(0), true);
      else waitW();
      legend('Wind speed at 10 m (kn)', WIND_BANDS);
    } else if (L === 'Visibility') {
      if (g.vis) this.smooth(g.vis, i, (v) => band(VIS_BANDS, v / 1852), us ? (v) => (v < 18520 ? (v / 1852).toFixed(1) : '10+') : (v) => (v / 1000).toFixed(0));
      else waitW();
      legend(`Visibility (${us ? 'NM' : 'km'})`, VIS_BANDS);
    } else if (L === 'Precipitation') {
      if (g.rain) {
        this.smooth(g.rain, i, (v) => (v >= 0.1 ? band(RAIN_BANDS, v) : null), (v) => (v < 0.1 ? '' : us ? (v / 25.4).toFixed(2) : v.toFixed(1)));
        if (g.rain.speed[i].every((row) => row.every((v) => (v || 0) < 0.1))) this.note('No rain or snow forecast around the beach this hour');
      } else waitW();
      legend(`Precipitation in the hour (${us ? 'in' : 'mm'})`, RAIN_BANDS);
    } else if (L === 'Cloud cover') {
      if (g.cloud) {
        this.smooth(g.cloud, i, (v) => (v >= 10 ? band(CLOUD_BANDS, v) : null), (v) => `${v.toFixed(0)}%`);
        if (g.cloud.speed[i].every((row) => row.every((v) => (v || 0) < 10))) this.note('Clear sky around the beach this hour');
      } else waitW();
      this.legend('Cloud cover (% of the sky)', [['#2a3a4c', '<10'], ...CLOUD_BANDS.map((x) => [x[1], x[2]])]);
    } else if (L === 'Air temperature') {
      if (g.air) this.smooth(g.air, i, (v) => band(AIR_BANDS, v), (v) => (us ? `${gd.cToF(v).toFixed(0)}°` : `${v.toFixed(0)}°`));
      else waitW();
      legend(`Air temperature at 2 m (°${us ? 'F' : 'C'})`, AIR_BANDS);
    }
  }

  fillQuad(pts, col) {
    const c = this.ctx;
    c.globalAlpha = 0.5; c.fillStyle = col;
    c.beginPath(); c.moveTo(...pts[0]); for (const p of pts.slice(1)) c.lineTo(...p); c.closePath(); c.fill();
    c.globalAlpha = 1;
  }

  // Fill between neighbouring profiles, coloured by a value along them. rows: [lat, lon, reach,
  // [[x, value], ...], start?, where?]: start (m) where to begin (negative = inland of the
  // origin), where(x) -> [lat, lon] for a line that bends (an inlet's channel).
  strips(rows, az, colour, minval) {
    if (!rows) return;
    const step = Math.max(12, 3 * this.mpp());
    const [ox, oy] = unit(az);
    const at = (row) => (row[5] ? (x) => this.px(...row[5](x)) : (x) => this.px(...offset(row[0], row[1], ox * x, oy * x)));
    for (let k = 0; k + 1 < rows.length; k++) {
      const [, , r0, p0] = rows[k], [, , r1, p1] = rows[k + 1];
      const P0 = at(rows[k]), P1 = at(rows[k + 1]);
      const reach = Math.min(r0, r1);
      const bands = [];
      for (let x = rows[0].length > 4 ? rows[0][4] : 0; x < reach; x += step) {
        const x1 = Math.min(x + step, reach);
        const h0 = interp(p0, (x + x1) / 2), h1 = interp(p1, (x + x1) / 2);
        const col = h0 != null && h1 != null && (h0 + h1) / 2 >= minval ? colour((h0 + h1) / 2) : null;
        if (bands.length && bands[bands.length - 1][2] === col) bands[bands.length - 1][1] = x1;
        else bands.push([x, x1, col]);
      }
      for (const [xa, xb, col] of bands) {
        if (!col) continue;
        const n = Math.max(1, Math.trunc((xb - xa) / Math.max(step, 25)));     // follow a bend
        const xx = [];
        for (let j = 0; j <= n; j++) xx.push(xa + (xb - xa) * j / n);
        this.fillQuad([...xx.map(P0), ...xx.slice().reverse().map(P1)], col);
      }
    }
  }

  label(x, y, text, size = 11) {
    const c = this.ctx;
    c.font = `bold ${size}px -apple-system, "Segoe UI", Roboto, sans-serif`;
    c.textAlign = 'center'; c.textBaseline = 'middle';
    c.lineWidth = 3; c.strokeStyle = '#000'; c.strokeText(text, x, y);
    c.fillStyle = '#fff'; c.fillText(text, x, y);
  }

  smallArrow(x, y, az, len = 11) {
    const c = this.ctx, [ux, uy] = this.vec(az);
    const x0 = x - ux * len, y0 = y - uy * len, x1 = x + ux * len, y1 = y + uy * len;
    for (const [col, w] of [['#000', 4], ['#fff', 2]]) {
      c.strokeStyle = col; c.fillStyle = col; c.lineWidth = w;
      c.beginPath(); c.moveTo(x0, y0); c.lineTo(x1, y1); c.stroke();
      const hx = -uy, hy = ux;
      c.beginPath(); c.moveTo(x1 + ux * 3, y1 + uy * 3); c.lineTo(x1 - ux * 6 + hx * 4, y1 - uy * 6 + hy * 4);
      c.lineTo(x1 - ux * 6 - hx * 4, y1 - uy * 6 - hy * 4); c.closePath(); c.fill();
    }
  }

  // The ocean models' 1/12-degree cells, labelled when big enough on screen.
  cells(g, i, colour, label, arrows = false, toward = true) {
    const sp = g.speed[i], dr = g.dirn[i], h = 1 / 24;
    g.lats.forEach((la, r) => g.lons.forEach((lo, k) => {
      const v = sp[r][k];
      if (v == null) return;
      const [x0, y0] = this.px(la + h, lo - h), [x1, y1] = this.px(la - h, lo + h);
      if (x1 < 0 || y1 < 0 || x0 > this.W || y0 > this.H) return;
      this.fillQuad([[x0, y0], [x1, y0], [x1, y1], [x0, y1]], colour(v));
    }));
    const cell = Math.abs(this.px(g.lats[0], g.lons[1])[0] - this.px(g.lats[0], g.lons[0])[0]);
    if (cell < 26) return;
    g.lats.forEach((la, r) => g.lons.forEach((lo, k) => {
      const v = sp[r][k], d = dr[r][k];
      const [x, y] = this.px(la, lo);
      if (v == null || x < 10 || y < 10 || x > this.W - 10 || y > this.H - 10) return;
      if (arrows && d != null) this.smallArrow(x, y, toward ? d : d + 180);
      const t = label(v);
      if (t) this.label(x, arrows ? y + 15 : y, t);
    }));
  }

  // Weather grid, blended between the points, with values (and wind arrows) at the points.
  smooth(g, i, colour, label, arrows = false) {
    const sp = g.speed[i], dr = g.dirn[i], n = g.lats.length, m = g.lons.length;
    const at = (lat, lon) => {
      const fr = (lat - g.lats[0]) / (g.lats[n - 1] - g.lats[0]) * (n - 1);
      const fc = (lon - g.lons[0]) / (g.lons[m - 1] - g.lons[0]) * (m - 1);
      if (!(fr >= 0 && fr <= n - 1 && fc >= 0 && fc <= m - 1)) return null;
      const r0 = Math.min(Math.floor(fr), n - 2), c0 = Math.min(Math.floor(fc), m - 2);
      const a = fr - r0, b = fc - c0;
      const v = [sp[r0][c0], sp[r0][c0 + 1], sp[r0 + 1][c0], sp[r0 + 1][c0 + 1]];
      if (v.some((x) => x == null)) return null;
      return v[0] * (1 - a) * (1 - b) + v[1] * (1 - a) * b + v[2] * a * (1 - b) + v[3] * a * b;
    };
    const blk = 12, c = this.ctx;
    c.globalAlpha = 0.5;
    for (let y = 0; y < this.H; y += blk) {
      let x0 = 0, colr = null;
      for (let x = 0; x < this.W + blk; x += blk) {
        const v = x < this.W ? at(...this.ll(x + blk / 2, y + blk / 2)) : null;   // past the edge: ends the last run
        const col = v != null ? colour(v) : null;
        if (col !== colr) {
          if (colr) { c.fillStyle = colr; c.fillRect(x0, y, x - x0, blk); }
          x0 = x; colr = col;
        }
      }
    }
    c.globalAlpha = 1;
    const gap = Math.abs(this.px(g.lats[0], g.lons[1])[0] - this.px(g.lats[0], g.lons[0])[0]);
    const every = Math.max(1, Math.ceil(45 / Math.max(gap, 1)));
    g.lats.forEach((la, r) => g.lons.forEach((lo, k) => {
      if (r % every || k % every) return;
      const [x, y] = this.px(la, lo);
      const s = sp[r][k], d = dr[r][k];
      if (s == null || x < 10 || y < 10 || x > this.W - 10 || y > this.H - 10) return;
      if (arrows && d != null) this.smallArrow(x, y, d + 180, 12);
      const t = label(s);
      if (t) this.label(x, arrows ? y + 15 : y, t);
    }));
  }

  legend(title, items) {
    const c = this.ctx, w = 34, y = this.H - 8;
    const width = 8 + w * items.length + 4;
    c.fillStyle = 'rgba(20,32,44,.92)'; c.strokeStyle = '#5a6b7c'; c.lineWidth = 1;
    c.fillRect(4, y - 32, Math.max(width, 200), 38); c.strokeRect(4, y - 32, Math.max(width, 200), 38);
    c.font = 'bold 11px -apple-system, "Segoe UI", Roboto, sans-serif';
    c.textAlign = 'left'; c.textBaseline = 'middle'; c.fillStyle = '#fff';
    c.fillText(title, 9, y - 23);
    let x = 8;
    c.font = 'bold 9px -apple-system, "Segoe UI", Roboto, sans-serif'; c.textAlign = 'center';
    for (const [col, lab] of items) {
      c.fillStyle = col; c.fillRect(x, y - 13, w - 2, 15);
      c.fillStyle = '#000'; c.fillText(lab, x + (w - 2) / 2, y - 5);
      x += w;
    }
  }

  note(text) {
    const c = this.ctx;
    c.font = 'bold 12px -apple-system, "Segoe UI", Roboto, sans-serif';
    const w = c.measureText(text).width;
    const y = this.H - 56;
    c.fillStyle = 'rgba(20,32,44,.92)'; c.fillRect(4, y - 11, w + 12, 22);
    c.fillStyle = '#fff'; c.textAlign = 'left'; c.textBaseline = 'middle'; c.fillText(text, 10, y);
  }

  // ---------------------------------------------------------------- barb, arrows, key
  drawWx(wx, bx, by) {
    const c = this.ctx, b = this.beach;
    const [ox, oy] = this.vec(b.shore.offshoreAz);
    const col = '#ff5cf0';
    const kn = wx.curMs * gd.KN;
    const half = Math.max(wx.surfM / 2 / this.mpp(), 22);
    let cx = bx + ox * half, cy = by + oy * half;
    if (wx.arrowAt) [cx, cy] = this.px(...wx.arrowAt);     // an inlet: over the bar
    if (kn < 0.1) {
      for (const [s, w] of [['#000', 4], [col, 2]]) { c.strokeStyle = s; c.lineWidth = w; c.beginPath(); c.arc(cx, cy, 5, 0, 2 * Math.PI); c.stroke(); }
    } else {
      const L = Math.min(34 + 45 * kn, 120);
      this.bigArrow(cx, cy, wx.curTo, L, col, 4, 0);
    }
    const d = half + 110;
    const wx_ = Math.min(Math.max(bx + ox * d, 60), this.W - 60), wy_ = Math.min(Math.max(by + oy * d, 90), this.H - 80);
    this.barb(wx_, wy_, wx.windFrom, wx.windKn, b.shore.lat < 0);
    const [ax, ay] = [-oy, ox];
    const d2 = half + 190;
    wx.swells.forEach((sw, n) => {
      const side = wx.swells.length === 1 ? 0 : (n === 0 ? -1 : 1) * 32;
      const sx = Math.min(Math.max(bx + ox * d2 + ax * side, 70), this.W - 70);
      const sy = Math.min(Math.max(by + oy * d2 + ay * side, 100), this.H - 80);
      this.bigArrow(sx, sy, sw.from + 180, Math.min(46 + 14 * sw.ft, 110), SWELL_COLOURS[n], 5, 2);
    });
    // key, top left
    const rows = [[wx.time, '#fff'], [`Wind ${wx.windKn.toFixed(0)} kn, gusts ${wx.gustKn.toFixed(0)}, from ${compass(wx.windFrom)} (${wx.windFrom.toFixed(0)}°)`, '#fff'],
      [(wx.curLabel || 'Longshore current') + ' ' + (kn < 0.1 ? 'slack' : wx.curText), col]];
    wx.swells.forEach((sw, n) => rows.push([sw.text, SWELL_COLOURS[n]]));
    if (wx.waterC != null) rows.push(['Water ' + gd.fmtTemp(wx.waterC), '#9fe3ff']);
    c.font = 'bold 12px -apple-system, "Segoe UI", Roboto, sans-serif';
    const w = Math.max(...rows.map((r) => c.measureText(r[0]).width)) + 14;
    c.fillStyle = 'rgba(20,32,44,.92)'; c.strokeStyle = '#5a6b7c'; c.lineWidth = 1;
    c.fillRect(50, 6, w, 8 + 16 * rows.length); c.strokeRect(50, 6, w, 8 + 16 * rows.length);
    c.textAlign = 'left'; c.textBaseline = 'middle';
    rows.forEach(([t, fg], k) => { c.fillStyle = fg; c.fillText(t, 57, 18 + 16 * k); });
  }

  // An arrow pointing toward bearing `to`; crests > 0 adds wave-crest bars across the tail.
  bigArrow(x, y, to, L, colour, width, crests) {
    const c = this.ctx, [ux, uy] = this.vec(to), px = -uy, py = ux;
    const x0 = x - ux * L / 2, y0 = y - uy * L / 2, x1 = x + ux * L / 2, y1 = y + uy * L / 2;
    for (const [col, w, head] of [['#000', width + 3, 10], [colour, width, 8]]) {
      c.strokeStyle = col; c.fillStyle = col; c.lineWidth = w; c.lineCap = 'round';
      c.beginPath(); c.moveTo(x0, y0); c.lineTo(x1 - ux * head, y1 - uy * head); c.stroke();
      c.beginPath(); c.moveTo(x1 + ux * (head === 10 ? 2 : 0), y1 + uy * (head === 10 ? 2 : 0));
      c.lineTo(x1 - ux * head * 2 + px * head, y1 - uy * head * 2 + py * head);
      c.lineTo(x1 - ux * head * 2 - px * head, y1 - uy * head * 2 - py * head); c.closePath(); c.fill();
      for (let k = 0; k < crests; k++) {
        const f = [0.12, 0.32][k];
        const mx = x0 + ux * L * f, my = y0 + uy * L * f;
        c.lineWidth = w === width ? 3 : 5;
        c.beginPath(); c.moveTo(mx - px * 10, my - py * 10); c.lineTo(mx + px * 10, my + py * 10); c.stroke();
      }
    }
    c.lineCap = 'butt';
  }

  // Wind barb: the staff points to where the wind comes FROM; feathers 5/10/50 kn.
  barb(x, y, windFrom, kn, south) {
    const c = this.ctx;
    const r = Math.round(kn / 5) * 5;
    if (r < 5) {
      for (const [col, w] of [['#000', 4], ['#fff', 2]]) { c.strokeStyle = col; c.lineWidth = w; c.beginPath(); c.arc(x, y, 7, 0, 2 * Math.PI); c.stroke(); }
      return;
    }
    const [sx, sy] = this.vec(windFrom);
    const [px, py] = this.vec(windFrom + (south ? -90 : 90));
    const staff = 46, step = 7, feather = 18;
    const segs = [[x, y, x + sx * staff, y + sy * staff]], polys = [];
    let pos = staff;
    const n50 = Math.floor(r / 50), rest = r % 50, n10 = Math.floor(rest / 10), n5 = rest % 10 ? 1 : 0;
    for (let k = 0; k < n50; k++) {
      const ax = x + sx * pos, ay = y + sy * pos;
      polys.push([[ax, ay], [ax + px * feather - sx * 4, ay + py * feather - sy * 4], [x + sx * (pos - step * 1.4), y + sy * (pos - step * 1.4)]]);
      pos -= step * 1.8;
    }
    for (let k = 0; k < n10; k++) {
      const ax = x + sx * pos, ay = y + sy * pos;
      segs.push([ax, ay, ax + px * feather + sx * 5, ay + py * feather + sy * 5]);
      pos -= step;
    }
    if (n5) {
      if (pos === staff) pos -= step;
      const ax = x + sx * pos, ay = y + sy * pos;
      segs.push([ax, ay, ax + px * feather / 2 + sx * 2.5, ay + py * feather / 2 + sy * 2.5]);
    }
    c.lineCap = 'round';
    for (const [col, w] of [['#000', 5], ['#fff', 2]]) {
      c.strokeStyle = col; c.lineWidth = w;
      for (const sg of segs) { c.beginPath(); c.moveTo(sg[0], sg[1]); c.lineTo(sg[2], sg[3]); c.stroke(); }
      for (const pg of polys) {
        c.fillStyle = '#fff'; c.beginPath(); c.moveTo(...pg[0]); c.lineTo(...pg[1]); c.lineTo(...pg[2]); c.closePath(); c.fill(); c.stroke();
      }
    }
    c.lineCap = 'butt';
    c.fillStyle = '#fff'; c.strokeStyle = '#000'; c.lineWidth = 1;
    c.beginPath(); c.arc(x, y, 3, 0, 2 * Math.PI); c.fill(); c.stroke();
  }
}
