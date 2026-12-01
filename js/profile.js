// The surf profile: a cross-section of the seabed for the selected hour, with the sea level,
// wave height band, break lines, where set waves break and the longshore current, and the
// tide curve for the 24 hours around that hour underneath (tap it to pick an hour). At an
// inlet: the channel from the outer marker to the picked point, with the tidal current.
import * as gd from './guidance.js';
import { TIDE_BANDS } from './mapview.js';

const FONT = '-apple-system, "Segoe UI", Roboto, sans-serif';

export class ProfileView {
  constructor(canvas, onPickHour) {
    this.cv = canvas;
    this.ctx = canvas.getContext('2d');
    this.onPickHour = onPickHour;
    this.beach = null;
    this.which = 0;
    this.reach = 'auto';
    this.band = null;
    canvas.addEventListener('click', (e) => this.click(e));
    new ResizeObserver(() => this.draw()).observe(canvas);
  }

  show(beach, hours, k, units) {
    this.beach = beach; this.hours = hours; this.k = k; this.units = units;
    this.draw();
  }

  draw() {
    const cv = this.cv, c = this.ctx;
    const W = cv.clientWidth, H = cv.clientHeight;
    if (!W || !H) return;
    const dpr = window.devicePixelRatio || 1;
    if (cv.width !== Math.round(W * dpr) || cv.height !== Math.round(H * dpr)) {
      cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
    }
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    c.fillStyle = '#fff'; c.fillRect(0, 0, W, H);
    this.band = null;
    if (!this.beach) {
      c.fillStyle = '#555'; c.font = `14px ${FONT}`; c.textAlign = 'center';
      c.fillText('Pick a place on the map first.', W / 2, H / 2);
      return;
    }
    const j = Math.min(this.which, this.beach.transects.length - 1);
    const hour = this.hours[this.k];
    const res = hour.results[j];
    const t = this.beach.transects[j];
    const u = this.units;
    const f = u === 'US' ? gd.FT : 1, un = u === 'US' ? 'ft' : 'm';
    const inl = this.beach.inlet;
    let far;
    if (this.reach === 'auto') {
      far = 400;
      if (res && res.setBreakX) far = Math.max(far, res.setBreakX * 1.35);
      if (inl) far = inl.endX;
    } else far = inl ? Math.min(+this.reach, inl.endX) : +this.reach;
    const near = inl ? inl.pickX : -60;
    const pts = [];
    t.xs.forEach((x, i) => { if (near <= x && x <= far) pts.push([x, t.zs[i]]); });
    if (pts.length < 2) return;
    const wl = hour.wl;
    const zmin = Math.min(...pts.map((p) => p[1]));
    let top = Math.max(Math.max(...pts.map((p) => p[1])), wl + 1) + 0.5;
    if (res) top = Math.max(top, wl + Math.max(0, ...res.points.map((p) => p.hs)) * 0.6 + 0.5);
    const tideH = H >= 380 ? 120 : 0;
    const Lm = 40, R = W - 10, T = 34, B = H - 34 - tideH;
    const X = (x) => R - (x - near) / (far - near) * (R - Lm);
    const Y = (z) => T + (top - z) / (top - zmin) * (B - T);

    c.fillStyle = '#cfe6f7'; c.fillRect(Lm, Y(wl), R - Lm, B - Y(wl));
    c.fillStyle = '#e3cf9c'; c.strokeStyle = '#a88d4e'; c.lineWidth = 1;
    c.beginPath(); c.moveTo(X(pts[0][0]), Y(pts[0][1]));
    for (const [x, z] of pts) c.lineTo(X(x), Y(z));
    c.lineTo(X(pts[pts.length - 1][0]), B); c.lineTo(X(pts[0][0]), B); c.closePath(); c.fill(); c.stroke();

    if (res) {
      c.font = `bold 11px ${FONT}`; c.textAlign = 'center'; c.textBaseline = 'top';
      res.lines.forEach((ln, n) => {
        const x1 = X(Math.min(ln.xOut, far)), x2 = X(Math.max(ln.xIn, near));
        c.fillStyle = 'rgba(232,120,110,.35)'; c.fillRect(x1, T, x2 - x1, Y(wl) - 2 - T);
        c.fillStyle = '#111';
        c.fillText(`${(ln.hb * f).toFixed(1)} ${un}`, (x1 + x2) / 2, T + 2 + (n % 2) * 26);
        c.fillText(ln.kind === 'collapsing/surging' ? 'surging' : ln.kind, (x1 + x2) / 2, T + 14 + (n % 2) * 26);
      });
      if (inl) {
        // on a strong current the waves can break now and then over a long stretch
        const segs = [];
        let seg = null;
        for (const p of res.points.slice().sort((a, b) => b.x - a.x)) {
          if (near <= p.x && p.x <= far && p.qb >= gd.Q_OCCASIONAL) seg = seg ? [seg[0], p.x] : [p.x, p.x];
          else if (seg) { segs.push(seg); seg = null; }
        }
        if (seg) segs.push(seg);
        for (const [xa, xb] of segs) {
          if (res.lines.some((ln) => ln.xOut >= xb && ln.xIn <= xa)) continue;
          c.fillStyle = 'rgba(232,120,110,.2)'; c.fillRect(X(xa), T + 18, X(xb) - X(xa), Y(wl) - 2 - T - 18);
          c.fillStyle = '#a93226'; c.font = `10px ${FONT}`; c.textAlign = 'center';
          c.fillText('some waves', (X(xa) + X(xb)) / 2, T + 20); c.fillText('breaking', (X(xa) + X(xb)) / 2, T + 31);
        }
      }
      if (res.setBreakX && res.setBreakX <= far) {
        const x = X(res.setBreakX);
        c.strokeStyle = '#c0392b'; c.setLineDash([4, 3]); c.beginPath(); c.moveTo(x, T + 18); c.lineTo(x, Y(wl)); c.stroke(); c.setLineDash([]);
        c.fillStyle = '#c0392b'; c.font = `10px ${FONT}`; c.textAlign = 'left';
        c.fillText('sets', x + 3, T + 20); c.fillText('break', x + 3, T + 31);
      }
      const hi = [], lo = [];
      for (const p of res.points) if (near <= p.x && p.x <= far && p.hs > 0) { hi.push([X(p.x), Y(wl + p.hs / 2)]); lo.push([X(p.x), Y(wl - p.hs / 2)]); }
      if (hi.length > 1) {
        c.strokeStyle = '#1f5fa8'; c.lineWidth = 2; c.beginPath(); hi.forEach((p, i) => (i ? c.lineTo(...p) : c.moveTo(...p))); c.stroke();
        c.lineWidth = 1; c.setLineDash([3, 2]); c.beginPath(); lo.forEach((p, i) => (i ? c.lineTo(...p) : c.moveTo(...p))); c.stroke(); c.setLineDash([]);
      }
      const vm = Math.max(0, ...res.points.map((p) => Math.abs(p.v)));
      if (vm > 0.05) {
        const cur = res.points.filter((p) => near <= p.x && p.x <= far).map((p) => [X(p.x), B - 4 - Math.abs(p.v) / vm * 26]);
        c.strokeStyle = '#8e44ad'; c.lineWidth = 2; c.beginPath(); cur.forEach((p, i) => (i ? c.lineTo(...p) : c.moveTo(...p))); c.stroke();
        c.fillStyle = '#8e44ad'; c.font = `10px ${FONT}`; c.textAlign = 'left'; c.textBaseline = 'middle';
        const what = hour.v0 > 0 ? 'flood, inward' : 'ebb, outward';
        c.fillText(inl ? `tidal current, ${what} (max ${gd.fmtV(vm, u)})` : `longshore current (max ${gd.fmtV(vm, u)})`, Lm + 4, B - 36);
      }
      if (res.blockedX != null && near <= res.blockedX && res.blockedX <= far) {
        const x = X(res.blockedX);
        c.strokeStyle = '#7b1fa2'; c.lineWidth = 2; c.beginPath(); c.moveTo(x, T + 34); c.lineTo(x, Y(wl)); c.stroke(); c.lineWidth = 1;
        c.fillStyle = '#7b1fa2'; c.font = `bold 10px ${FONT}`; c.textAlign = 'right'; c.textBaseline = 'top';
        c.fillText('waves blocked', x - 3, T + 36); c.fillText('by the ebb', x - 3, T + 47);
      }
    }
    if (inl) {                                  // the throat, the bar crest, the marker, your point
      const marks = [[0, 'throat'], [inl.barX, 'bar']];
      if (inl.markerX != null) marks.push([inl.markerX, 'outer marker']);
      if (inl.pickX < -60) marks.push([inl.pickX, 'your point']);
      c.font = `bold 10px ${FONT}`; c.textBaseline = 'middle';
      for (const [xx, name] of marks) {
        if (!(near <= xx && xx <= far) || (name === 'bar' && inl.barX <= 40)) continue;
        c.strokeStyle = '#6d4c41'; c.setLineDash([2, 3]); c.beginPath(); c.moveTo(X(xx), Y(wl) + 2); c.lineTo(X(xx), B); c.stroke(); c.setLineDash([]);
        const right = name === 'your point';
        c.fillStyle = '#6d4c41'; c.textAlign = right ? 'right' : 'left';
        c.fillText(name, X(xx) + (right ? -3 : 3), B - 50);
      }
    }
    c.strokeStyle = '#2471a3'; c.lineWidth = 1; c.beginPath(); c.moveTo(Lm, Y(wl)); c.lineTo(R, Y(wl)); c.stroke();
    // axes
    c.strokeStyle = '#000'; c.beginPath(); c.moveTo(Lm, B); c.lineTo(R, B); c.stroke();
    c.fillStyle = '#000'; c.font = `10px ${FONT}`; c.textAlign = 'center'; c.textBaseline = 'top';
    const dk = u === 'US' ? gd.YD : 1;
    const spanD = (far - Math.min(near, 0)) * dk;
    const step = spanD <= 500 ? 100 : spanD <= 1200 ? 200 : spanD <= 3000 ? 500 : 1000;
    for (let d = near < 0 ? -Math.trunc(-near * dk / step) * step : 0; d / dk <= far; d += step) {
      if (d / dk < near) continue;
      c.beginPath(); c.moveTo(X(d / dk), B); c.lineTo(X(d / dk), B + 4); c.stroke();
      c.fillText(String(d), X(d / dk), B + 6);
    }
    c.fillText(inl ? `${u === 'US' ? 'yd' : 'm'} from the throat along the channel: ${inl.marker ? 'outer marker' : 'sea'} left, your point right`
      : `distance off the water's edge (${u === 'US' ? 'yd' : 'm'}); beach on the right`, (Lm + R) / 2, B + 19);
    const span = (top - zmin) * f;
    const zstep = span < 8 ? 1 : span < 16 ? 2 : span < 40 ? 5 : 10;
    c.textAlign = 'right'; c.textBaseline = 'middle';
    for (let z = Math.ceil(zmin * f / zstep) * zstep; z <= top * f; z += zstep) {
      c.beginPath(); c.moveTo(Lm - 4, Y(z / f)); c.lineTo(Lm, Y(z / f)); c.stroke();
      c.fillText(String(z), Lm - 6, Y(z / f));
    }
    c.textAlign = 'left'; c.textBaseline = 'top'; c.font = `11px ${FONT}`;
    c.fillText(`elevation (${un}); sea level now ${(wl * f >= 0 ? '+' : '') + (wl * f).toFixed(1)} ${un}; red = breaking`, 6, 4);
    c.fillText('blue band = wave height; dashed red = where set waves start breaking', 6, 17);
    if (tideH) this.drawTide(Lm, R, B + 52, H - 18, f, un);
  }

  drawTide(L, R, BT, BB, f, un) {
    const c = this.ctx, hours = this.hours, k = this.k, n = hours.length;
    let a = Math.max(0, k - 12);
    const b = Math.min(n - 1, a + 24);
    a = Math.max(0, b - 24);
    if (b - a < 2) return;
    const lv = [];
    for (let j = a; j <= b; j++) lv.push(hours[j].wl * f);
    let lo = Math.min(...lv), hi = Math.max(...lv);
    const pad = Math.max((hi - lo) * 0.22, 0.15);
    lo -= pad; hi += pad;
    const X = (j) => L + (j - a) / (b - a) * (R - L);
    const Y = (v) => BB - (v - lo) / (hi - lo) * (BB - BT);
    c.fillStyle = '#f7fbfe'; c.strokeStyle = '#9bb7cc'; c.fillRect(L, BT, R - L, BB - BT); c.strokeRect(L, BT, R - L, BB - BT);
    c.font = `10px ${FONT}`; c.textAlign = 'center'; c.textBaseline = 'top'; c.fillStyle = '#000';
    for (let j = a; j <= b; j++) {
      const hh = Number(hours[j].time.slice(11, 13));
      if (hh % 6 === 0) {
        c.strokeStyle = '#e1ebf2'; c.beginPath(); c.moveTo(X(j), BT); c.lineTo(X(j), BB); c.stroke();
        c.fillText(hh === 0 ? gd.niceTime(hours[j].time).slice(0, 3) : hours[j].time.slice(11, 16), X(j), BB + 2);
      }
    }
    // Fill under the curve with the map's tide height colours, so each height reads the same
    // colour here as on the map's "Tide height" layer.
    c.save(); c.beginPath(); c.moveTo(L, BB);
    lv.forEach((v, i) => c.lineTo(X(a + i), Y(v))); c.lineTo(R, BB); c.closePath(); c.clip();
    c.globalAlpha = 0.8;
    let below = -1e9;
    for (const [top, col] of TIDE_BANDS) {
      const y0 = Math.min(BB, Y(Math.max(below * f, lo))), y1 = Math.max(BT, Y(Math.min(top * f, hi)));
      below = top;
      if (y0 <= y1) continue;
      c.fillStyle = col; c.fillRect(L, y1, R - L, y0 - y1);
    }
    c.restore();
    // Thin height marks for the band edges inside the chart, labelled like the map key.
    const us = f !== 1;
    c.font = `9px ${FONT}`; c.textAlign = 'right'; c.textBaseline = 'middle';
    for (let j = 0; j < TIDE_BANDS.length - 1; j++) {
      const v = TIDE_BANDS[j][0] * f;
      if (v <= lo || v >= hi) continue;
      const yy = Y(v);
      c.strokeStyle = '#0003'; c.setLineDash([3, 3]); c.beginPath(); c.moveTo(L, yy); c.lineTo(R, yy); c.stroke(); c.setLineDash([]);
      c.fillStyle = '#334'; c.fillText(Math.abs(v) < 1e-9 ? '0' : `${v >= 0 ? '+' : ''}${us ? v.toFixed(0) : v.toFixed(1)}`, L - 2, yy);
    }
    c.strokeStyle = '#2471a3'; c.lineWidth = 2; c.beginPath();
    lv.forEach((v, i) => (i ? c.lineTo(X(a + i), Y(v)) : c.moveTo(X(a), Y(v)))); c.stroke(); c.lineWidth = 1;
    if (this.beach.inlet) {
      // the tidal current in the throat over the same hours, flood up and ebb down about a
      // dotted zero line, on its own scale
      const vs = [];
      for (let j = a; j <= b; j++) vs.push(hours[j].v0);
      const vm = Math.max(0.2, ...vs.map(Math.abs));
      const mid = (BT + BB) / 2, half = (BB - BT) / 2 - 6;
      const Yv = (v) => mid - v / vm * half;
      c.strokeStyle = '#b48ad1'; c.setLineDash([1, 3]); c.beginPath(); c.moveTo(L, mid); c.lineTo(R, mid); c.stroke(); c.setLineDash([]);
      c.strokeStyle = '#8e44ad'; c.lineWidth = 2; c.beginPath();
      vs.forEach((v, i) => (i ? c.lineTo(X(a + i), Yv(v)) : c.moveTo(X(a), Yv(v)))); c.stroke(); c.lineWidth = 1;
      const kn = f !== 1 ? vm * gd.KN : vm, cu = f !== 1 ? 'kn' : 'm/s';
      // on the right-hand edge, clear of the tide's labels at the left
      c.fillStyle = '#8e44ad'; c.font = `bold 9px ${FONT}`; c.textAlign = 'right';
      c.textBaseline = 'top'; c.fillText(`flood ${kn.toFixed(1)} ${cu}`, R - 3, BT + 2);
      c.textBaseline = 'bottom'; c.fillText(`ebb ${kn.toFixed(1)} ${cu}`, R - 3, BB - 2);
    }
    c.font = `bold 10px ${FONT}`; c.textBaseline = 'bottom'; c.fillStyle = '#1b4f72';
    for (let i = 1; i < lv.length - 1; i++) {
      const [y0, y1, y2] = [lv[i - 1], lv[i], lv[i + 1]];
      const high = y1 >= y0 && y1 > y2, low = y1 <= y0 && y1 < y2;
      if (!high && !low) continue;
      const den = y0 - 2 * y1 + y2;
      const d = Math.max(-0.5, Math.min(0.5, den ? 0.5 * (y0 - y2) / den : 0));
      const level = y1 - 0.25 * (y0 - y2) * d;
      const hh = Number(hours[a + i].time.slice(11, 13)) + Number(hours[a + i].time.slice(14, 16)) / 60 + d;
      const when = `${String(Math.floor(((hh % 24) + 24) % 24)).padStart(2, '0')}:${String(Math.round((((hh % 1) + 1) % 1) * 60) % 60).padStart(2, '0')}`;
      const x = X(a + i + d), y = Y(level);
      c.beginPath(); c.arc(x, y, 3, 0, 2 * Math.PI); c.fill();
      c.textAlign = x < L + 50 ? 'left' : x > R - 50 ? 'right' : 'center';
      c.fillText(`${high ? 'High' : 'Low'} ${when} ${(level >= 0 ? '+' : '') + level.toFixed(1)}`, x, y - 5);
    }
    const x = X(k), y = Y(hours[k].wl * f);
    c.strokeStyle = '#c0392b'; c.lineWidth = 2; c.beginPath(); c.moveTo(x, BT); c.lineTo(x, BB); c.stroke(); c.lineWidth = 1;
    c.fillStyle = '#c0392b'; c.beginPath(); c.arc(x, y, 5, 0, 2 * Math.PI); c.fill();
    c.fillStyle = '#000'; c.font = `bold 11px ${FONT}`; c.textAlign = 'left'; c.textBaseline = 'bottom';
    c.fillText(this.beach.inlet ? `Tide (${un}) and current (purple), 24 h — tap` : `Tide (${un}), 24 h — tap to pick an hour`, L, BT - 3);
    const w = this.beach.forecast.get('sea_surface_temperature', hours[k].i);
    if (w != null) { c.textAlign = 'right'; c.fillStyle = '#1f5fa8'; c.fillText('Water ' + gd.fmtTemp(w), R, BT - 3); }
    this.band = [a, b, L, R, BT, BB];
  }

  click(e) {
    if (!this.band || !this.onPickHour) return;
    const r = this.cv.getBoundingClientRect();
    const x = e.clientX - r.left, y = e.clientY - r.top;
    const [a, b, L, R, BT, BB] = this.band;
    if (x >= L && x <= R && y >= BT - 14 && y <= BB + 16) this.onPickHour(Math.round(a + (x - L) / (R - L) * (b - a)));
  }
}
