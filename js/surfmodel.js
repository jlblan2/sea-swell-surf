// Nearshore wave model along one cross-shore beach profile. A line-for-line port of the
// Windows app's surfmodel.py (same physics, same constants), checked against it by tests.html.
//
// - linear wave theory for wave speed, group speed and wavelength at every depth
// - refraction by Snell's law on straight, parallel depth contours; shoaling by energy flux
// - depth-induced breaking with the Baldock et al. (1998) random-wave model, breaker index of
//   Battjes & Stive (1985): waves can break on a bar, re-form in the trough, break again
// - the longshore current from the breaking waves (Longuet-Higgins 1970)
// - breaker type from the surf similarity (Iribarren) number at each break line
//
// Profile x is metres OFFSHORE from the shoreline (x < 0 on land), z bottom elevation (m,
// negative under water), wl the water level (tide) in the same datum. Heights are Hs.
import { mod } from './geo.js';

export const G = 9.81;
const RHO = 1025.0;
export const H_DRY = 0.05;
const CF = 0.007;
const Q_START = 0.08;
const Q_END = 0.03;
const Q_SETS = 0.02;
const RAD = Math.PI / 180;

// ------------------------------------------------------------ linear wave theory
export function wavenumber(T, h) {
  const w = 2 * Math.PI / T;
  h = Math.max(h, 0.01);
  const k0 = w * w / G;
  const kh0 = k0 * h;
  if (kh0 > 30) return k0;
  const k = k0 / Math.pow(Math.tanh(Math.pow(kh0, 0.75)), 2 / 3);
  const t = Math.tanh(k * h);
  const f = G * k * t - w * w;
  const df = G * t + G * k * h * (1 - t * t);
  return k - f / df;
}

export function celerities(T, h) {
  const k = wavenumber(T, h);
  const C = 2 * Math.PI / T / k;
  const kh2 = 2 * k * Math.max(h, 0.01);
  const n = kh2 > 40 ? 0.5 : 0.5 * (1 + kh2 / Math.sinh(kh2));
  return [k, C, n * C];
}

export function deepWavelength(T) {
  return G * T * T / (2 * Math.PI);
}

// Angle (-180..180) between where waves come FROM and the offshore direction; 0 = straight in.
export function relAngle(fromDir, offshoreAz) {
  return mod(fromDir - offshoreAz + 180, 360) - 180;
}

export function transform(H, T, thetaDeg, h1, h2) {
  const [, C1, Cg1] = celerities(T, h1);
  const [, C2, Cg2] = celerities(T, h2);
  const t1 = thetaDeg * RAD;
  const s2 = Math.max(-1, Math.min(1, Math.sin(t1) * C2 / C1));
  const t2 = Math.asin(s2);
  const ks = Math.sqrt(Cg1 / Cg2);
  const kr = Math.sqrt(Math.max(Math.cos(t1), 1e-6) / Math.max(Math.cos(t2), 1e-6));
  return [H * ks * kr, t2 / RAD];
}

// ------------------------------------------------------------ combining wave trains
// train: {name, height, period, fromDir}
export function combine(trains, offshoreAz, hModel, hStart) {
  const parts = [];
  const detail = [];
  for (const tr of trains) {
    if (!tr || tr.height == null || tr.period == null || tr.fromDir == null) continue;
    if (tr.height < 0.02 || tr.period < 1.5) continue;
    const th = relAngle(tr.fromDir, offshoreAz);
    if (Math.abs(th) >= 87) {
      detail.push({ train: tr, h: 0, theta: th, reaches: false });
      continue;
    }
    const [H2, th2] = transform(tr.height, tr.period, th, hModel, hStart);
    parts.push([H2, tr.period, th2]);
    detail.push({ train: tr, h: H2, theta: th2, reaches: true });
  }
  if (!parts.length) return { hs: 0, period: 8, theta: 0, trains: detail };
  const E = parts.map((p) => p[0] * p[0]);
  const hs = Math.sqrt(E.reduce((a, b) => a + b, 0));
  let main = 0;
  E.forEach((e, i) => { if (e > E[main]) main = i; });
  let sx = 0, cx = 0;
  parts.forEach((p, i) => { sx += E[i] * Math.sin(p[2] * RAD); cx += E[i] * Math.cos(p[2] * RAD); });
  return { hs, period: parts[main][1], theta: Math.atan2(sx, cx) / RAD, trains: detail };
}

// ------------------------------------------------------------ the profile model
export function breakerKind(xi) {
  if (xi < 0.4) return 'spilling';
  if (xi < 2.0) return 'plunging';
  return 'collapsing/surging';
}

// xs ascending (offshore = larger x), zs bottom elevation, wl water level, inc the incident sea.
export function runProfile(xs, zs, wl, inc, gamma) {
  const T = inc.period;
  const L0 = deepWavelength(T);
  const hrms = inc.hs / Math.SQRT2;
  if (gamma == null) gamma = 0.5 + 0.4 * Math.tanh(33 * hrms / L0);
  const fp = 1 / T;
  const n = xs.length;
  const pts = xs.map((x, i) => ({ x, z: zs[i], h: wl - zs[i], hs: 0, qb: 0, theta: 0, v: 0, diss: 0 }));
  let i0 = n - 1;
  while (i0 > 0 && pts[i0].h <= H_DRY) i0--;
  const h0 = pts[i0].h;
  const [, C0, Cg0] = celerities(T, h0);
  const pSnell = Math.sin(inc.theta * RAD) / C0;
  let F = RHO * G * hrms * hrms / 8 * Cg0 * Math.cos(inc.theta * RAD);

  function local(h, F) {
    const [k, C, Cg] = celerities(T, h);
    const s = Math.max(-0.999, Math.min(0.999, pSnell * C));
    const c = Math.sqrt(1 - s * s);
    const H = Math.sqrt(Math.max(8 * F / (RHO * G * Cg * c), 0));
    const Hm = 0.88 / k * Math.tanh(gamma * k * h / 0.88);
    const q = H > 1e-4 ? Math.exp(-((Hm / H) ** 2)) : 0;
    const D = 0.25 * RHO * G * fp * q * (Hm * Hm + H * H);
    return [k, C, s, H, q, D];
  }

  let dead = false;
  for (let i = i0; i >= 0; i--) {
    const p = pts[i];
    if (p.h <= H_DRY || dead || F <= 0) {
      if (p.h <= H_DRY && i < i0) dead = true;
      continue;
    }
    let [, , s, H, q, D] = local(p.h, F);
    p.hs = H * Math.SQRT2; p.qb = q; p.theta = Math.asin(s) / RAD; p.diss = D;
    if (i === 0) break;
    const dx = xs[i] - xs[i - 1];
    const nsub = D * dx < 0.1 * F ? 1 : Math.min(60, Math.floor(D * dx / (0.1 * F)) + 1);
    for (let j = 0; j < nsub; j++) {
      if (j) {
        const f = j / nsub;
        const h = wl - (zs[i] + (zs[i - 1] - zs[i]) * f);
        if (h <= H_DRY) break;
        D = local(h, F)[5];
      }
      F = Math.max(F - D * dx / nsub, 0);
    }
  }
  longshoreCurrent(pts, T);
  return analyse(pts, T, L0, gamma);
}

function longshoreCurrent(pts, T) {
  const raw = pts.map((p) => {
    if (p.hs <= 0 || p.h <= H_DRY) return 0;
    const [k, C] = celerities(T, p.h);
    const hrms = p.hs / Math.SQRT2;
    const kh = k * p.h;
    const um = kh < 20 ? Math.PI * hrms / (T * Math.sinh(kh)) : 0;
    if (um < 1e-3) return 0;
    const force = p.diss * Math.sin(p.theta * RAD) / C;
    return force / (RHO * CF * um * 2 / Math.PI);
  });
  const n = pts.length;
  for (let i = 0; i < n; i++) {
    let lo = i, hi = i;
    while (lo > 0 && pts[i].x - pts[lo - 1].x <= 15) lo--;
    while (hi < n - 1 && pts[hi + 1].x - pts[i].x <= 15) hi++;
    let sum = 0;
    for (let j = lo; j <= hi; j++) sum += raw[j];
    pts[i].v = pts[i].hs > 0 ? sum / (hi - lo + 1) : 0;
  }
}

function analyse(pts, T, L0, gamma) {
  const wet = pts.filter((p) => p.hs > 0);
  const shorelineX = wet.length ? Math.min(...wet.map((p) => p.x)) : 0;
  const setPts = wet.filter((p) => p.qb >= Q_SETS);
  const setX = setPts.length ? Math.max(...setPts.map((p) => p.x)) : null;

  const lines = [];
  let seg = null;
  // offshore to shore (stable for equal x, as in Python's sorted)
  const order = wet.map((p, i) => [p, i]).sort((a, b) => (b[0].x - a[0].x) || (a[1] - b[1])).map((a) => a[0]);
  for (const p of order) {
    if (seg === null && p.qb >= Q_START) seg = [p];
    else if (seg !== null) {
      if (p.qb < Q_END) { lines.push(makeLine(seg, pts, L0, false)); seg = null; }
      else seg.push(p);
    }
  }
  if (seg) lines.push(makeLine(seg, pts, L0, true));
  if (lines.length && lines[lines.length - 1].xIn - shorelineX < 6) lines[lines.length - 1].atShore = true;

  if (lines.length) {
    const big = lines.reduce((a, b) => (b.hb > a.hb ? b : a));
    const pb = pts.reduce((a, b) => (Math.abs(b.x - big.xOut) < Math.abs(a.x - big.xOut) ? b : a));
    const tb = pb.theta * RAD;
    const vk = 1.17 * Math.sqrt(G * big.hb / Math.SQRT2) * Math.abs(Math.sin(tb) * Math.cos(tb));
    const peak = pts.length ? Math.max(...pts.map((p) => Math.abs(p.v))) : 0;
    if (peak > 1.3 * vk && peak > 0) {
      const f = 1.3 * vk / peak;
      for (const p of pts) p.v *= f;
    }
  }
  const vmaxP = pts.length ? pts.reduce((a, b) => (Math.abs(b.v) > Math.abs(a.v) ? b : a)) : null;
  const surfWidth = lines.length ? lines[0].xOut - shorelineX : 0;
  return {
    points: pts, period: T, gamma, shorelineX, setBreakX: setX, lines,
    vMax: vmaxP ? vmaxP.v : 0, vMaxX: vmaxP ? vmaxP.x : 0, surfWidth,
  };
}

function makeLine(seg, pts, L0, atShore) {
  const first = seg[0];
  let hb = first.hs;
  for (const p of pts) if (first.x <= p.x && p.x <= first.x + 120 && p.hs > hb) hb = p.hs;
  let crest = seg.reduce((a, b) => (b.h < a.h ? b : a));
  let run = first.x - crest.x;
  if (run < 10) {
    const near = pts.filter((p) => first.x - 30 <= p.x && p.x <= first.x);
    crest = near.reduce((a, b) => (b.h < a.h ? b : a));
    run = Math.max(first.x - crest.x, 10);
  }
  const slope = Math.max((first.h - crest.h) / run, 0.002);
  const xi = slope / Math.sqrt(Math.max(hb, 0.05) / L0);
  return {
    xOut: first.x, xIn: seg[seg.length - 1].x, depth: first.h, hb,
    qbMax: Math.max(...seg.map((p) => p.qb)), slope, iribarren: xi, kind: breakerKind(xi), atShore,
  };
}

// Seconds between sets when two similar swells from about the same direction beat, else null.
export function groupPeriod(trains) {
  const sw = trains.filter((t) => t && t.height && t.period && t.height > 0.1)
    .sort((a, b) => b.height - a.height);
  if (sw.length < 2) return null;
  const [a, b] = sw;
  if (b.height / a.height < 0.35 || Math.abs(a.period - b.period) < 0.3) return null;
  if (Math.abs(relAngle(a.fromDir, b.fromDir)) > 30) return null;
  const gp = a.period * b.period / Math.abs(a.period - b.period);
  return gp >= 6 * Math.max(a.period, b.period) ? gp : null;
}
