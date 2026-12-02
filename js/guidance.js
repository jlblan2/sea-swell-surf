// Turns the model's numbers into a surf report, boat guidance and a surfing rating for one
// hour. Port of guidance.py.
import { G, H_DRY, relAngle, groupPeriod, waveOnCurrent, currentFactor } from './surfmodel.js';
import * as es from './estuary.js';
import { compass, mod } from './geo.js';

export const FT = 3.28084;
export const KN = 1.94384;
export const YD = 1.09361;

export const DEFAULTS = {
  boat_ft: 25, speed_kn: 10, limit_ft: 4, units: 'US', mode: 'boat', ability: 'intermediate',
  // estuary: kind 'beach' = surf on an open beach, 'estuary' = an inlet's bar
  kind: 'beach', draft_ft: 3, peak_kn: 2, lag_min: 60,
};

// surfing: [ideal from, ideal to, most a surfer at this level should paddle out in] (ft)
export const SURF_ABILITY = { beginner: [1, 3, 4], intermediate: [2.5, 6, 8], advanced: [4, 15, 30] };
export const SURF_RANK = { FLAT: 0, POOR: 1, FAIR: 2, GOOD: 3, 'VERY GOOD': 4, 'TOO BIG': -1 };

const f0 = (x) => x.toFixed(0);
const f1 = (x) => x.toFixed(1);
const sign = (s) => (s.startsWith('-') ? s : '+' + s);

export function windRelation(windFrom, offshoreAz) {
  const rel = relAngle(windFrom, offshoreAz);
  if (Math.abs(rel) <= 45) return 'onshore';
  if (Math.abs(rel) >= 135) return 'offshore';
  return 'cross-shore';
}

function setHeight(res) {
  if (!res || !res.lines.length) return 0;
  const worst = res.lines.reduce((a, b) => (b.hb > a.hb ? b : a));
  return Math.min(1.27 * worst.hb, 0.9 * worst.depth + 0.5 * worst.hb);
}

export const fmtH = (m, u) => (u === 'US' ? `${f1(m * FT)} ft` : `${f1(m)} m`);
export const fmtD = (m, u) => (u === 'US' ? `${f0(m * YD)} yd` : `${f0(m)} m`);
export const fmtTide = (m, u) => (u === 'US' ? `${sign(f1(m * FT))} ft` : `${sign((m).toFixed(2))} m`);
export const fmtV = (ms, u) => (u === 'US' ? `${f1(ms * KN)} kn` : `${f1(ms)} m/s`);
export const cToF = (c) => c * 9 / 5 + 32;
export function fmtTemp(c, short = false) {
  if (c == null) return '-';
  return short ? `${f0(cToF(c))}°F ${f0(c)}°C` : `${f0(cToF(c))}°F / ${f1(c)}°C`;
}

export function midIndex(beach) {
  let best = 0;
  beach.transects.forEach((t, j) => { if (Math.abs(t.offsetM) < Math.abs(beach.transects[best].offsetM)) best = j; });
  return best;
}

// Report for hours[k] at the chosen point (the middle profile).
export function report(beach, hours, k, s) {
  const h = hours[k];
  const fc = beach.forecast;
  const az = beach.shore.offshoreAz;
  const units = s.units;
  const mid = midIndex(beach);
  const res = h.results[mid];
  const boatM = s.boat_ft / FT, limitM = s.limit_ft / FT, vb = s.speed_kn / KN;

  const wind = fc.get('wind_speed_10m', h.i) || 0;
  const gust = fc.get('wind_gusts_10m', h.i) || wind;
  const wdir = fc.get('wind_direction_10m', h.i) || 0;
  const wrel = windRelation(wdir, az);

  const nxt = k + 1 < hours.length ? hours[k + 1].wl : h.wl;
  const prv = k > 0 ? hours[k - 1].wl : h.wl;
  const trend = nxt - prv > 0.04 ? 'rising' : nxt - prv < -0.04 ? 'falling' : 'near slack';

  let lane = null;
  beach.transects.forEach((t, j) => {
    const r = h.results[j];
    const score = setHeight(r) + 0.001 * (r ? r.surfWidth : 0);
    if (!lane || score < lane[0]) lane = [score, t.offsetM, r];
  });

  const lines = res ? res.lines : [];
  const hb = lines.length ? Math.max(...lines.map((l) => l.hb)) : 0;
  const hSet = setHeight(res);
  const worst = lines.length ? lines.reduce((a, b) => (b.hb > a.hb ? b : a)) : null;
  const kind = worst ? worst.kind : '-';
  const v = res ? res.vMax : 0;
  const curTo = v > 0 ? mod(az - 90, 360) : mod(az + 90, 360);

  const reasons = [];
  let status = 'GO';
  if (!lines.length) {
    status = 'NO SURF';
    reasons.push('No break lines expected between the open sea and the beach.');
  } else {
    const r = hSet / boatM;
    if (hSet > limitM) {
      status = 'NO-GO';
      reasons.push(`Set waves about ${fmtH(hSet, units)}, above your ${f0(s.limit_ft)} ft limit.`);
    }
    if (r >= 0.35) {
      status = 'NO-GO';
      reasons.push(`Set waves are ${f0(r * 100)}% of the boat's length (capsize and pitchpole risk rises sharply above about a third).`);
    }
    if (kind === 'plunging' && hSet >= 0.25 * boatM) {
      status = 'NO-GO';
      reasons.push("Plunging breakers a quarter of the boat's length or more.");
    }
    if (status !== 'NO-GO') {
      if (hSet > 0.6 * limitM) { status = 'CAUTION'; reasons.push(`Set waves about ${fmtH(hSet, units)}, near your limit.`); }
      if (r >= 0.2) { status = 'CAUTION'; reasons.push(`Set waves are ${f0(r * 100)}% of the boat's length.`); }
      if (kind === 'plunging' && hSet >= 0.6) { status = 'CAUTION'; reasons.push('Plunging (hollow, dumping) breakers.'); }
      if (Math.abs(v) >= 0.75) { status = 'CAUTION'; reasons.push(`Strong longshore current, ${fmtV(Math.abs(v), units)}.`); }
      if (wrel === 'onshore' && wind >= 20) { status = 'CAUTION'; reasons.push(`Onshore wind ${f0(wind)} kn makes a confused, steep surf.`); }
    }
    if (status === 'GO') reasons.push(`Breakers about ${fmtH(hb, units)} (${kind}), within your limits.`);
  }

  let c = 0, transit = 0, meetOut = 0, meetIn = 0;
  if (worst) {
    c = Math.sqrt(G * (worst.depth + 0.5 * worst.hb));
    transit = res.surfWidth / vb;
    const T = res.period;
    meetOut = transit / T * (1 + vb / c);
    meetIn = transit / T * (1 - vb / c);
  }

  const T = h.incs.length ? h.incs[mid].period : 8;
  const gp = groupPeriod(h.trains);
  const sets = gp && gp < 600
    ? `Two swells beating: sets about every ${f1(gp / 60)} min (${f0(gp / T)} waves), with a lull between.`
    : `Sets usually every 8-15 waves (about ${f1(8 * T / 60)}-${f1(15 * T / 60)} min); watch several sets before committing.`;

  const why = [];
  let score = 0;
  if (hb >= 0.5) { score++; why.push('breakers half a metre or more'); }
  if (hb >= 1.0) score++;
  if (res && Math.abs(h.incs[mid].theta) < 20 && T >= 8) { score++; why.push('swell arriving nearly straight in'); }
  if (res && (lines.length >= 2 || (lines.length && !lines[0].atShore))) { score++; why.push('a sandbar with a trough inside it'); }
  const outer = h.results.filter((r) => r && r.lines.length >= 1).map((r) => r.lines[0].depth);
  if (outer.length >= 3 && Math.max(...outer) - Math.min(...outer) > 0.6 && hb >= 0.4) {
    score++; why.push('the bar is uneven along the beach (possible rip channels)');
  }
  const rip = score <= 1 ? 'Low' : score <= 3 ? 'Moderate' : 'High';

  const notes = [];
  if (beach.shore.coarse) notes.push(beach.shore.note);
  if (wrel === 'offshore' && wind >= 10) {
    notes.push('Offshore wind holds the faces up: waves break later and more abruptly than shown, and spray off the crests hides the next wave.');
  } else if (wrel === 'onshore' && wind >= 12) {
    notes.push('Onshore wind crumbles the waves: they break earlier and spill, with short-period chop on top.');
  }
  const laneR = lane[2];
  const rep = {
    status, reasons, hb, hSet, kind, lines, surfWidth: res ? res.surfWidth : 0,
    setBreakX: res ? res.setBreakX : null, current: Math.abs(v), currentTo: curTo,
    windKn: wind, gustKn: gust, windFrom: wdir, windRel: wrel, rip, ripWhy: why,
    laneOffset: lane[1], laneHSet: setHeight(laneR), laneWidth: laneR ? laneR.surfWidth : 0,
    waveSpeedKn: c * KN, transit, meetOut, meetIn, sets, tide: h.wl, tideTrend: trend, notes,
    waterC: fc.get('sea_surface_temperature', h.i), period: T,
  };
  [rep.surf, rep.surfWhy] = surfRating(rep, s);
  return rep;
}

export function wetsuit(c) {
  const f = cToF(c);
  if (f >= 75) return 'boardshorts or a swimsuit (a rash guard for sun)';
  if (f >= 70) return 'boardshorts with a neoprene top, or a shorty';
  if (f >= 65) return 'a 2 mm spring suit or a 3/2 mm full suit';
  if (f >= 60) return 'a 3/2 mm full suit';
  if (f >= 55) return 'a 4/3 mm full suit, booties optional';
  if (f >= 50) return 'a 5/4 mm full suit with booties, gloves and a hood';
  return 'a 5/4 or 6/5 mm hooded full suit, 5-7 mm booties and gloves';
}

const aAn = (w) => ('aeiou'.includes(w[0].toLowerCase()) ? 'an ' : 'a ') + w;

// Sun's elevation (deg) at a Date (NOAA's approximate formulas).
export function sunElevation(lat, lon, date) {
  const start = Date.UTC(date.getUTCFullYear(), 0, 1);
  const n = Math.floor((date.getTime() - start) / 86400000) + 1;
  const hr = date.getUTCHours() + date.getUTCMinutes() / 60;
  const g = 2 * Math.PI / 365 * (n - 1 + (hr - 12) / 24);
  const decl = 0.006918 - 0.399912 * Math.cos(g) + 0.070257 * Math.sin(g) - 0.006758 * Math.cos(2 * g) +
    0.000907 * Math.sin(2 * g) - 0.002697 * Math.cos(3 * g) + 0.00148 * Math.sin(3 * g);
  const eqt = 229.18 * (0.000075 + 0.001868 * Math.cos(g) - 0.032077 * Math.sin(g) -
    0.014615 * Math.cos(2 * g) - 0.040849 * Math.sin(2 * g));
  const ha = ((hr * 60 + eqt + 4 * lon) / 4 - 180) * Math.PI / 180;
  const la = lat * Math.PI / 180;
  const cz = Math.sin(la) * Math.sin(decl) + Math.cos(la) * Math.cos(decl) * Math.cos(ha);
  return 90 - Math.acos(Math.max(-1, Math.min(1, cz))) * 180 / Math.PI;
}

export function sizeWord(ft) {
  for (const [top, word] of [[1, 'ankle high'], [2, 'knee high'], [3, 'waist high'], [4, 'chest high'],
    [5.5, 'about head high'], [8, 'overhead'], [12, 'well overhead'], [1e9, 'double overhead or more']]) {
    if (ft < top) return word;
  }
  return '';
}

export function surfRating(rep, s) {
  const ab = s.ability || 'intermediate';
  const [lo, hi, most] = SURF_ABILITY[ab] || SURF_ABILITY.intermediate;
  const u = s.units || 'US';
  const size = rep.hb * FT, sets = rep.hSet * FT;
  if (!rep.lines.length || size < 1) return ['FLAT', ['Little or no breaking surf at this point.']];
  if (sets > most) {
    return ['TOO BIG', [`Set waves about ${fmtH(rep.hSet, u)}: more than ${aAn(ab)} surfer should paddle out in (about ${fmtH(most / FT, u)}).`]];
  }
  let score = 0;
  const why = [];
  const word = sizeWord(size);
  if (lo <= size && size <= hi) { score += 2; why.push(`Waves ${fmtH(rep.hb, u)} (${word}): a good size for ${aAn(ab)} surfer.`); }
  else if (size < lo) why.push(`Waves ${fmtH(rep.hb, u)} (${word}): small for ${aAn(ab)} surfer.`);
  else { score += 1; why.push(`Waves ${fmtH(rep.hb, u)} (${word}): on the big side for ${aAn(ab)} surfer.`); }
  const T = Math.round(rep.period);
  if (T >= 12) { score += 2; why.push(`Long-period groundswell (${T} s): powerful, well-spaced waves.`); }
  else if (T >= 9) { score += 1; why.push(`Mid-period swell (${T} s).`); }
  else if (T >= 7) why.push(`Short-period swell (${T} s): weaker waves, close together.`);
  else { score -= 1; why.push(`Wind swell (${T} s): weak, messy waves.`); }
  const w = rep.windKn, rel = rep.windRel;
  if (w < 5) { score += 2; why.push(`Light wind (${f0(w)} kn): glassy.`); }
  else if (rel === 'offshore') {
    if (w <= 15) { score += 2; why.push(`Offshore wind ${f0(w)} kn: clean, groomed faces.`); }
    else why.push(`Strong offshore wind ${f0(w)} kn: hard to get into waves, heavy spray.`);
  } else if (rel === 'cross-shore') {
    if (w < 10) why.push(`Light cross-shore wind ${f0(w)} kn: some texture.`);
    else { score -= 1; why.push(`Cross-shore wind ${f0(w)} kn: choppy, with a sideways drift.`); }
  } else if (w < 10) { score -= 1; why.push(`Onshore wind ${f0(w)} kn: bumpy, mushy faces.`); }
  else { score -= 2; why.push(`Onshore wind ${f0(w)} kn: blown out.`); }
  if (rep.kind === 'spilling') {
    if (ab === 'beginner') score += 1;
    why.push('Spilling breakers: soft, crumbly waves, forgiving and good for longboards.');
  } else if (rep.kind === 'plunging') {
    if (ab === 'beginner') { score -= 1; why.push('Plunging breakers: hollow and dumping, not for beginners.'); }
    else { score += 1; why.push('Plunging breakers: hollow, powerful waves with steep take-offs.'); }
  } else { score -= 2; why.push('Collapsing/surging breakers: shorebreak that dumps on the sand.'); }
  if (rep.lines.every((l) => l.atShore) && rep.kind !== 'spilling') { score -= 1; why.push('Only a shorebreak: waves close out near the sand.'); }
  if (rep.current >= 0.75) { score -= 1; why.push(`Strong longshore drift, ${fmtV(rep.current, u)}.`); }
  const rating = score >= 6 ? 'VERY GOOD' : score >= 4 ? 'GOOD' : score >= 2 ? 'FAIR' : 'POOR';
  return [rating, why];
}

// Local "YYYY-MM-DDTHH:MM" forecast time (at the beach) -> Date in UTC.
export function localToDate(t, utcOffset) {
  const [d, hm] = t.split('T');
  const [y, mo, da] = d.split('-').map(Number);
  const [hh, mm] = hm.split(':').map(Number);
  return new Date(Date.UTC(y, mo - 1, da, hh, mm) - utcOffset * 1000);
}

export function niceTime(t) {
  const [d, hm] = t.split('T');
  const [y, mo, da] = d.split('-').map(Number);
  const wd = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][new Date(Date.UTC(y, mo - 1, da)).getUTCDay()];
  return `${wd} ${String(da).padStart(2, '0')} ${hm}`;
}

// Best daylight surf in the next `span` hours: ['Sat 28 07:00-10:00  GOOD', ...]
export function bestWindows(beach, hours, reports, k, span = 72) {
  const sh = beach.shore, off = beach.forecast.utcOffset;
  const seq = [];
  for (let j = k; j < Math.min(k + span, hours.length); j++) {
    const d = localToDate(hours[j].time, off);
    if (sunElevation(sh.lat, sh.lon, new Date(d.getTime() + 30 * 60000)) > 0) seq.push([j, SURF_RANK[reports[j].surf] || 0]);
  }
  const top = seq.length ? Math.max(...seq.map((x) => x[1])) : 0;
  if (top < SURF_RANK.FAIR) return [];
  const runs = [];
  let cur = [];
  for (const [j, r] of seq) {
    if (r >= top && cur.length && j === cur[cur.length - 1] + 1) cur.push(j);
    else {
      if (cur.length) runs.push(cur);
      cur = r >= top ? [j] : [];
    }
  }
  if (cur.length) runs.push(cur);
  const name = Object.keys(SURF_RANK).find((n) => SURF_RANK[n] === top);
  return runs.slice(0, 4).map((run) => {
    const endH = (Number(hours[run[run.length - 1]].time.slice(11, 13)) + 1) % 24;
    return `${niceTime(hours[run[0]].time)}-${String(endH).padStart(2, '0')}:00  ${name}`;
  });
}

export function sideName(offsetM, offshoreAz) {
  if (Math.abs(offsetM) < 1) return 'at the chosen point';
  const az = offshoreAz + (offsetM > 0 ? 90 : -90);
  return `${f0(Math.abs(offsetM))} m to the ${compass(az)}`;
}

export function surfText(beach, rep, s, best = []) {
  const u = s.units;
  const az = beach.shore.offshoreAz;
  const out = [...rep.surfWhy, ''];
  rep.lines.forEach((ln, n) => {
    const where = ln.atShore ? "shorebreak at the water's edge" : `on the bar, ${fmtD(ln.xOut, u)} to ${fmtD(ln.xIn, u)} off the beach`;
    out.push(`Break ${n + 1}: ${where}; ${fmtH(ln.hb, u)} (${sizeWord(ln.hb * FT)}), ${ln.kind}.`);
  });
  if (rep.lines.length) out.push(`Sets to about ${fmtH(rep.hSet, u)}. ${rep.sets}`);
  if (rep.laneOffset !== 0 && rep.laneHSet < rep.hSet - 0.15) {
    out.push(`The waves are smaller ${sideName(rep.laneOffset, az)}: often a channel in the bar. A channel is an easier paddle out, but it is where rip currents run.`);
  }
  if (rep.current >= 0.15) {
    out.push(`Longshore current up to ${fmtV(rep.current, u)} toward ${compass(rep.currentTo)}: you will drift that way. Pick a mark on the beach and paddle back up now and then.`);
  }
  out.push(`Rip current risk: ${rep.rip}. A rip shows as a calmer, darker gap in the breakers, often with foam or murky water moving out. If caught, do not fight it: paddle parallel to the beach until you are out of it.`);
  out.push(`Tide: ${fmtTide(rep.tide, u)} and ${rep.tideTrend}. On a sandbar, waves usually break harder and hollower at lower tide and get softer at high tide.`);
  if (rep.waterC != null) out.push(`Water ${fmtTemp(rep.waterC)}: ${wetsuit(rep.waterC)}.`);
  if (best.length) {
    out.push('', 'Best daylight surf in the next 3 days:');
    best.forEach((b) => out.push('  ' + b));
  }
  out.push('', 'Check the beach flags and the National Weather Service surf zone forecast, surf with a friend, and watch the sets for a while before paddling out.');
  rep.notes.forEach((n) => out.push('Note: ' + n));
  return out;
}

export function adviceText(beach, rep, s) {
  const u = s.units;
  const az = beach.shore.offshoreAz;
  const out = [];
  if (rep.status === 'NO SURF') {
    out.push('No surf expected at this hour. Normal launching and landing cautions apply; watch for an occasional larger set breaking on the bar.');
    return out;
  }
  out.push(`Surf zone about ${fmtD(rep.surfWidth, u)} wide with ${rep.lines.length} break line${rep.lines.length !== 1 ? 's' : ''}. At ${f0(s.speed_kn)} kn you are in it for about ${f0(rep.transit)} s.`);
  if (rep.laneOffset !== 0 && rep.laneHSet < rep.hSet - 0.15) {
    out.push(`Calmest lane: ${sideName(rep.laneOffset, az)} (set waves about ${fmtH(rep.laneHSet, u)}). A gap in the bar like this is often a rip channel: it carries you seaward, which helps going out and works against you coming in.`);
  }
  if (rep.current >= 0.15) {
    out.push(`Longshore current up to ${fmtV(rep.current, u)} setting toward ${compass(rep.currentTo)} (${f0(rep.currentTo)}°), strongest just inside the break. Allow for set when lining up on your lane.`);
  }
  out.push(rep.sets, '', 'DEPARTING (heading out through the surf)');
  out.push(`- Wait just inside the break and watch. Go as the last wave of a set breaks; you meet about ${f0(rep.meetOut)} waves on the way out, so you need the lull.`);
  out.push('- Take every wave bow-on, square to the crest. Ease the throttle just before a breaking crest so the bow lifts instead of launching, then power on through.');
  if (rep.kind === 'plunging') out.push('- These are plunging breakers: never be under a curling lip. Get over a wave before it breaks or wait for it to break and punch through the white water.');
  out.push('', 'APPROACHING (heading in through the surf)');
  out.push('- Stop outside the outermost break ' +
    (rep.setBreakX ? `(about ${fmtD(rep.setBreakX, u)} off the beach, where the biggest set waves start breaking)` : '') +
    ' and count the sets.');
  if (rep.waveSpeedKn > 0) out.push(`- Waves in the break run about ${f0(rep.waveSpeedKn)} kn. Follow the last wave of a set in on its back, matching about ${f0(rep.waveSpeedKn)} kn; never ride down the face.`);
  out.push('- Keep the stern square to the seas to avoid broaching. If a wave is about to overtake you, power up on its back or let it pass under you with the stern square.');
  if (rep.kind === 'collapsing/surging') out.push('- Steep beach: waves surge up the face and pull back hard (backwash). Beach the boat quickly and get it above the swash.');
  out.push('', `Tide: ${fmtTide(rep.tide, u)} and ${rep.tideTrend}. More water over the bars (higher tide) usually means smaller, gentler breakers on the bars.`);
  if (rep.waterC != null) {
    const cold = cToF(rep.waterC) < 60 ? ' Cold water: anyone who goes in faces cold shock in the first minute and loses the use of their hands within minutes; wear immersion protection and lifejackets.' : '';
    out.push(`Water temperature ${fmtTemp(rep.waterC)}.${cold}`);
  }
  rep.notes.forEach((n) => out.push('Note: ' + n));
  return out;
}

// ------------------------------------------------------------ inlets (Estuary mode)
export const STATUS_RANK = { 'NO-GO': 0, CAUTION: 1, GO: 2 };
export const Q_OCCASIONAL = 0.01;   // at an inlet: this share of waves breaking counts as breakers
const pct = (r) => `${(r * 100).toFixed(0)}%`;
const spct = (r) => (r >= 0 ? '+' : '') + pct(r);

export function pos(x, u) {
  return x > 12 ? `${fmtD(x, u)} seaward of the throat` : x < -12 ? `${fmtD(-x, u)} inside the throat` : 'at the throat';
}

const nearest = (points, x) => points.reduce((a, b) => (Math.abs(b.x - x) < Math.abs(a.x - x) ? b : a));

// local "YYYY-MM-DDTHH:MM" + hours -> [y, mo, d, hh, mm, weekday] at the inlet
function addHours(t, f) {
  const [d, hm] = t.split('T');
  const [y, mo, da] = d.split('-').map(Number);
  const [hh, mm] = hm.split(':').map(Number);
  return new Date(Date.UTC(y, mo - 1, da, hh, mm) + f * 3600000);
}
const hhmm = (d) => `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`;
const dayHhmm = (d) => `${['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][d.getUTCDay()]} ${String(d.getUTCDate()).padStart(2, '0')} ${hhmm(d)}`;

// Slack waters in the next `span` hours: [[time text, 'before flood'|'before ebb'], ...]
function turns(hours, k, span = 13) {
  const out = [];
  for (let j = k; j < Math.min(k + span, hours.length - 1); j++) {
    const a = hours[j].v0, b = hours[j + 1].v0;
    if (a === 0 || (a > 0) === (b > 0)) continue;
    out.push([hhmm(addHours(hours[j].time, a / (a - b))), b > 0 ? 'before flood' : 'before ebb']);
  }
  return out;
}

// Report for hours[k] at an inlet: the bar for boats entering from sea and leaving from inland.
export function barReport(beach, hours, k, s) {
  const h = hours[k];
  const fc = beach.forecast;
  const inl = beach.inlet;
  const az = beach.shore.offshoreAz;               // down the channel, out to sea
  const u = s.units;
  const boatM = s.boat_ft / FT, limitM = s.limit_ft / FT, draft = (s.draft_ft ?? 3) / FT, vb = s.speed_kn / KN;
  const res = h.results[0], base = h.base ? h.base[0] : null;

  const wind = fc.get('wind_speed_10m', h.i) || 0;
  const gust = fc.get('wind_gusts_10m', h.i) || wind;
  const wdir = fc.get('wind_direction_10m', h.i) || 0;
  const wrel = windRelation(wdir, az);
  const nxt = k + 1 < hours.length ? hours[k + 1].wl : h.wl;
  const prv = k > 0 ? hours[k - 1].wl : h.wl;
  const trend = nxt - prv > 0.04 ? 'rising' : nxt - prv < -0.04 ? 'falling' : 'near slack';

  const v0 = h.v0;
  const st = es.stage(k > 0 ? hours[k - 1].v0 : v0, v0, k + 1 < hours.length ? hours[k + 1].v0 : v0);
  const lines = res ? res.lines : [];
  let hb = lines.length ? Math.max(...lines.map((l) => l.hb)) : 0;
  let hSet = setHeight(res);
  const worst = lines.length ? lines.reduce((a, b) => (b.hb > a.hb ? b : a)) : null;
  let kind = worst ? worst.kind : '-';
  const blocked = !!(res && res.blockedX != null);
  let ibar = 0;
  inl.xs.forEach((x, i) => { if (Math.abs(x - inl.barX) < Math.abs(inl.xs[ibar] - inl.barX)) ibar = i; });
  const along = es.channelCurrent(inl, v0, h.wl);
  const i0 = inl.xs.indexOf(0);
  const vTh = i0 >= 0 ? along[i0] : v0;
  let hsBar, vBar;
  if (res) { const p = nearest(res.points, inl.barX); hsBar = p.hs; vBar = p.v; } else { hsBar = 0; vBar = along[ibar]; }
  const hsBar0 = base ? nearest(base.points, inl.barX).hs : hsBar;
  const T = h.incs.length ? h.incs[0].period : 8;
  const depth = h.wl - inl.barZ;
  const x0 = inl.pickX, x1 = inl.endX != null ? inl.endX : 1e9;
  // The whole crossing, from the picked point out to the outer marker: the steepest seas, and
  // where some waves break (on a strong ebb they can break now and then over a long stretch).
  const scan = (r) => {
    let best = [0, null], brk = null;
    for (const p of r ? r.points : []) {
      if (!(x0 <= p.x && p.x <= x1) || p.hs <= 0.05 || p.h <= H_DRY) continue;
      const on = waveOnCurrent(T, p.h, p.v);
      const stp = on ? p.hs * on[0] / (2 * Math.PI) : 0.2;
      if (stp > best[0]) best = [stp, p];
      if (p.qb >= Q_OCCASIONAL && (brk === null || p.hs > brk.hs)) brk = p;
    }
    return [best, brk];
  };
  const [[steepNow, worstP], brkP] = scan(res);
  const [[steepSlack]] = scan(base);
  const steep = steepSlack > 0 ? steepNow / steepSlack : 1;
  const hsPath = res ? Math.max(0, ...res.points.filter((p) => x0 <= p.x && p.x <= x1).map((p) => p.hs)) : 0;
  if (!lines.length && brkP) {
    // occasional breakers on the current: judged like a break line
    hSet = Math.min(1.27 * brkP.hs, 0.78 * brkP.h + 0.5 * brkP.hs);
    hb = brkP.hs; kind = 'spilling';
  }
  if (blocked) {
    // waves stopped by the ebb break where they stop: judged like a break line too
    const pb = nearest(res.points, res.blockedX);
    if (pb.hs > hb) {
      hb = pb.hs; kind = 'spilling';
      hSet = Math.max(hSet, Math.min(1.27 * pb.hs, 0.78 * pb.h + 0.5 * pb.hs));
    }
  }
  const setBar = Math.max(hSet, Math.min(1.27 * hsBar, 0.78 * Math.max(depth, 0)));
  const clearance = depth - draft - 0.5 * setBar;
  // the shallowest water inside the throat, on the way to or from the picked point
  let shoal = null;
  const inside = inl.xs.map((x, i) => [x, inl.zs[i]]).filter(([x]) => x0 <= x && x < 0);
  if (inside.length) {
    const [sx, sz] = inside.reduce((a, b) => (b[1] > a[1] ? b : a));
    if (sz > inl.barZ) {
      const hsIn = res ? nearest(res.points, sx).hs : 0;
      shoal = [sx, h.wl - sz, h.wl - sz - draft - 0.5 * 1.27 * hsIn];
    }
  }
  const sogIn = vb + vBar, sogOut = vb - vBar;

  // wind chop on the inland water, for boats on their way out
  let chopHs = 0, chopT = 0, chopFetch = 0, chopFactor = 1;
  if (inl.fetch && wind >= 5) {
    const key = (Math.round(wdir / 10) * 10) % 360;
    if (inl.fetch[key]) {
      let dmean;
      [chopFetch, dmean] = inl.fetch[key];
      [chopHs, chopT] = es.fetchWaves(wind / KN, chopFetch, dmean);
      if (chopHs > 0.05 && chopT > 0.5) {
        // the chop runs downwind; the current along its way (the flood runs against it)
        const al = Math.cos(relAngle(wdir + 180, az) * Math.PI / 180);
        const [f] = currentFactor(chopT, Math.max(inl.depth, 1), -v0 * al);
        chopFactor = f;
        if (f) chopHs *= f;
      }
    }
  }

  const common = [], rIn = [], rOut = [];
  const bad = { common: 'GO', in: 'GO', out: 'GO' };
  const flag = (where, level, text) => {
    ({ common, in: rIn, out: rOut })[where].push(text);
    if (STATUS_RANK[level] < STATUS_RANK[bad[where]]) bad[where] = level;
  };
  const bx = res ? res.blockedX : null;
  const whereB = bx != null && bx < 0 ? 'inside the throat' : bx != null && bx <= inl.barX + 300 ? 'on the bar' : 'seaward of the bar';
  if (blocked) flag('common', 'CAUTION', `The ebb stops the incoming waves ${whereB}: they steepen and break right across the channel (a tide rip).`);
  if (brkP && !lines.length) {
    flag('common', 'CAUTION', `Steep seas on the current with some waves breaking ${pos(brkP.x, u)}: about ${fmtH(brkP.hs, u)}, ${pct(brkP.qb)} of waves breaking.`);
  }
  if (lines.length || brkP || blocked) {
    const r = hSet / boatM;
    if (hSet > limitM) flag('common', 'NO-GO', `Breaking set waves about ${fmtH(hSet, u)} on the crossing, above your ${f0(s.limit_ft)} ft limit.`);
    else if (hSet > 0.6 * limitM) flag('common', 'CAUTION', `Breaking set waves about ${fmtH(hSet, u)} on the crossing, near your limit.`);
    if (r >= 0.35) flag('common', 'NO-GO', `Breaking set waves are ${pct(r)} of the boat's length.`);
    else if (r >= 0.2) flag('common', 'CAUTION', `Breaking set waves are ${pct(r)} of the boat's length.`);
    if (kind === 'plunging' && hSet >= 0.25 * boatM) flag('common', 'NO-GO', "Plunging breakers a quarter of the boat's length or more.");
    else if (kind === 'plunging' && hSet >= 0.6) flag('common', 'CAUTION', 'Plunging (hollow, dumping) breakers on the crossing.');
  }
  if (!lines.length && !brkP && !blocked && 1.27 * hsPath > limitM) {
    flag('common', 'CAUTION', `Swell in the channel up to ${fmtH(hsPath, u)} (sets ${fmtH(1.27 * hsPath, u)}), above your breaker limit: the biggest sets may break.`);
  }
  const worstSet = 1.27 * (worstP ? worstP.hs : 0);
  if (v0 < 0 && steep >= 1.25 && worstSet >= 0.2 * boatM && !blocked) {
    flag('common', 'CAUTION', `The ebb makes the seas about ${pct(steep - 1)} steeper than at slack water.`);
  }
  if (clearance < 0.3) flag('common', 'NO-GO', `Only ${fmtH(Math.max(clearance, 0), u)} under the keel over the bar in the trough of a set wave.`);
  else if (clearance < 0.6) flag('common', 'CAUTION', `About ${fmtH(clearance, u)} under the keel over the bar in the trough of a set wave.`);
  if (shoal) {
    const [sx, sd, sc] = shoal;
    const msg = `under the keel at the shallowest spot in the channel, ${pos(sx, u)} (${fmtH(sd, u)} of water now).`;
    if (sc < 0.3) flag('common', 'NO-GO', `Only ${fmtH(Math.max(sc, 0), u)} ` + msg);
    else if (sc < 0.6) flag('common', 'CAUTION', `About ${fmtH(sc, u)} ` + msg);
  }
  if (wrel === 'onshore' && wind >= 15 && v0 < -0.5) {
    flag('common', 'CAUTION', `Wind against tide: ${f0(wind)} kn from the sea against the ebb heaps up short, steep seas at the mouth.`);
  }
  // entering: the ebb slows you over the bar, the flood carries you and the waves in
  if (sogIn <= 0.5) flag('in', 'NO-GO', `The ebb over the bar (${fmtV(Math.abs(vBar), u)}) is about as fast as you: you can't make way in.`);
  else if (lines.length && sogIn < 0.5 * vb) flag('in', 'CAUTION', `The ebb slows you to about ${fmtV(sogIn, u)} over the bar: a long time in the breakers.`);
  if (lines.length && vBar > 0.75 && hSet >= 0.15 * boatM) flag('in', 'CAUTION', 'Strong flood with following breakers: the stern is pushed and the boat can broach.');
  // leaving: the flood slows you, the ebb hurries you onto steepened waves; inland chop
  if (sogOut <= 0.5) flag('out', 'NO-GO', `The flood over the bar (${fmtV(Math.abs(vBar), u)}) is about as fast as you: you can't make way out.`);
  else if (lines.length && sogOut < 0.5 * vb) flag('out', 'CAUTION', `The flood slows you to about ${fmtV(sogOut, u)} over the bar: a long time in the breakers.`);
  if (chopFactor == null && chopHs > 0.1) flag('out', 'CAUTION', 'Wind chop inside is breaking where it meets the current at the mouth.');
  else if (chopHs > 0.6 * limitM || 1.27 * chopHs >= 0.2 * boatM) flag('out', 'CAUTION', `Wind chop about ${fmtH(chopHs, u)} on the inland water near the mouth.`);

  const worstOf = (...lv) => lv.reduce((a, b) => (STATUS_RANK[b] < STATUS_RANK[a] ? b : a));
  const sIn = worstOf(bad.common, bad.in), sOut = worstOf(bad.common, bad.out);
  const ok = `Bar waves about ${fmtH(hsBar, u)}` + (lines.length ? `, breakers ${fmtH(hb, u)} (${kind})` : ', not breaking') + ': within your limits.';
  if (sIn === 'GO' && !rIn.length) rIn.push(ok);
  if (sOut === 'GO' && !rOut.length) rOut.push(ok);
  const notes = [];
  if (beach.shore.coarse) notes.push(beach.shore.note);
  if (inl.width > 1500) notes.push('A wide river mouth: river flow (not included) can make the ebb much stronger than the tide alone, especially after heavy rain or snowmelt.');
  return {
    status: worstOf(sIn, sOut), statusIn: sIn, statusOut: sOut, reasonsIn: rIn, reasonsOut: rOut, common,
    hb, hSet, kind, lines, hsBar, hsBarSlack: hsBar0, steepRatio: steep, blocked, vThroat: vTh, vBar,
    stage: st, slacks: turns(hours, k), barDepth: depth, clearance, sogIn, sogOut,
    chopHs, chopT, chopFetch, chopFactor, windKn: wind, gustKn: gust, windFrom: wdir, windRel: wrel,
    tide: h.wl, tideTrend: trend, period: T, waterC: fc.get('sea_surface_temperature', h.i), notes,
    worstX: worstP ? worstP.x : null, worstHs: worstP ? worstP.hs : 0, worstSteep: steepNow,
    occasional: brkP && !lines.length ? [brkP.x, brkP.hs, brkP.qb] : null,
    surfWidth: 2 * Math.max(inl.barX, 0), current: Math.abs(vBar),
    currentTo: vBar < 0 ? az : mod(az + 180, 360),
  };
}

// The seas offshore for hours[k], as a marine forecast gives them: the significant height at
// the wave model's point, the bigger waves, the period, where they come from, what they are
// made of, and whether they build or ease over the next 6 hours.
export function seasText(fc, hours, k, u) {
  const i = hours[k].i;
  const hs = fc.get('wave_height', i);
  if (hs == null) return 'SEAS OFFSHORE: no sea forecast for this hour.';
  let line = `SEAS OFFSHORE: ${fmtH(hs, u)}`;
  if (hs >= 0.1) line += ` (some waves to ${fmtH(1.3 * hs, u)}, the biggest in an hour about ${fmtH(1.75 * hs, u)})`;
  const T = fc.get('wave_period', i), d = fc.get('wave_direction', i);
  if (T) line += `, wave period ${f0(T)} s`;
  if (d != null) line += `, from ${compass(d)} (${f0(d)}°)`;
  line += '.';
  const ww = fc.get('wind_wave_height', i) || 0, sw = fc.get('swell_wave_height', i) || 0;
  if (hs >= 0.1 && (ww || sw)) {
    line += ww > 1.5 * sw ? ' Mostly wind waves: short and steep.' : sw > 1.5 * ww ? ' Mostly swell.' : ' Swell and wind waves together.';
  }
  const nxt = [];
  for (let j = k + 1; j < Math.min(k + 7, hours.length); j++) { const v = fc.get('wave_height', hours[j].i); if (v != null) nxt.push(v); }
  if (nxt.length) {
    const hi = Math.max(...nxt), lo = Math.min(...nxt), step = Math.max(0.15, 0.1 * hs);
    if (hi - hs >= step && hi - hs >= hs - lo) line += ` Building to ${fmtH(hi, u)} in the next 6 hours.`;
    else if (hs - lo >= step) line += ` Easing to ${fmtH(lo, u)} in the next 6 hours.`;
    else line += ' About the same for the next 6 hours.';
  }
  return line;
}

// The table's Seas cell: height and period.
export function seasCell(fc, i, u) {
  const hs = fc.get('wave_height', i), T = fc.get('wave_period', i);
  if (hs == null) return '-';
  return fmtH(hs, u) + (T ? ` ${f0(T)}s` : '');
}

// '1.4 kn ebb' / '0.8 kn flood' / 'slack'
export function fmtCur(ms, u) {
  if (Math.abs(ms) < 0.07) return 'slack';
  return `${fmtV(Math.abs(ms), u)} ${ms > 0 ? 'flood' : 'ebb'}`;
}

// Best times to cross in the next `span` hours. which = 'in' or 'out'.
export function barWindows(beach, hours, reports, k, which, span = 72) {
  const sh = beach.shore, off = beach.forecast.utcOffset;
  let seq = [];
  for (let j = k; j < Math.min(k + span, hours.length); j++) {
    seq.push([j, STATUS_RANK[which === 'in' ? reports[j].statusIn : reports[j].statusOut]]);
  }
  let top = seq.length ? Math.max(...seq.map((x) => x[1])) : 0;
  if (top === 0) return [];
  let name = Object.keys(STATUS_RANK).find((n) => STATUS_RANK[n] === top);
  // When most hours are equally good, narrow it to the gentlest of them: the flood and the
  // slack, when the current is not steepening the seas.
  if (seq.filter(([, r]) => r >= top).length > seq.length / 2) {
    const gentle = seq.map(([j, r]) => [j, r + (r >= top && reports[j].steepRatio <= 1.05 ? 1 : 0)]);
    if (gentle.some(([, r]) => r > top)) { seq = gentle; top += 1; name += ', gentlest'; }
  }
  const runs = [];
  let cur = [];
  for (const [j, r] of seq) {
    if (r >= top && cur.length && j === cur[cur.length - 1] + 1) cur.push(j);
    else {
      if (cur.length) runs.push(cur);
      cur = r >= top ? [j] : [];
    }
  }
  if (cur.length) runs.push(cur);
  return runs.slice(0, 5).map((run) => {
    const t0 = addHours(hours[run[0]].time, 0);
    const t1 = addHours(hours[run[run.length - 1]].time, 1);
    let dark = 0;
    for (const j of run) {
      const d = localToDate(hours[j].time, off);
      if (sunElevation(sh.lat, sh.lon, new Date(d.getTime() + 30 * 60000)) <= 0) dark++;
    }
    const sameDay = t1.getUTCDate() === t0.getUTCDate() || t1.getUTCHours() === 0;
    const end = sameDay ? hhmm(t1) : dayHhmm(t1);
    const what = [];
    if (run.length <= 8) {
      for (const j of run) { const w = reports[j].stage.split(' ')[0]; if (!what.includes(w)) what.push(w); }
      if (dark * 2 > run.length) what.push('dark');
    }
    return `${dayHhmm(t0)}-${end} ${name}` + (what.length ? ` (${what.join(', ')})` : '');
  });
}

// Which stretch of the channel the forecast covers.
export function routeText(inl, u) {
  const here = Math.abs(inl.pickX) <= 12 ? 'your point at the throat' : `your point, ${pos(inl.pickX, u)}`;
  if (inl.marker) {
    return `Forecast along the channel from the outer marker, ${inl.marker.name} (${fmtD(inl.markerX, u)} seaward of the throat, ${fmtH(inl.marker.depth, u)} deep), in to ${here}.`;
  }
  const end = inl.endX != null ? inl.endX : inl.xs[inl.xs.length - 1];
  return `No channel buoys found on NOAA's charts here: forecast along a straight channel from ${fmtD(end, u)} seaward of the throat (past the bar) in to ${here}.`;
}

// Plain-language guidance for crossing an inlet's bar, both ways.
export function barText(beach, rep, s, bestIn = [], bestOut = []) {
  const u = s.units;
  const inl = beach.inlet;
  const az = beach.shore.offshoreAz;
  const out = [routeText(inl, u)];
  out.push(`Inlet ${fmtD(inl.width, u)} wide at the throat, ${fmtH(inl.depth, u)} deep (below mean sea level); the channel runs out to sea toward ${compass(az)} (${f0(az)}°).`);
  out.push(`The bar: the shallowest water in the channel is ${fmtD(inl.barX, u)} seaward of the throat, ${fmtH(-inl.barZ, u)} below mean sea level; with the tide now ${fmtH(rep.barDepth, u)} of water over it.`);
  const inside = inl.xs.map((x, i) => [x, inl.zs[i]]).filter(([x]) => x < 0);
  if (inside.length) {
    const [sx, sz] = inside.reduce((a, b) => (b[1] > a[1] ? b : a));
    if (sz > inl.barZ) {
      const wl = rep.barDepth + inl.barZ;
      out.push(`Inside, the channel is shallowest ${pos(sx, u)}: ${fmtH(-sz, u)} below mean sea level, ${fmtH(wl - sz, u)} now.`);
    }
  }
  const sl = rep.slacks.slice(0, 2).map(([t, w]) => `${w.replace('before ', 'turning to ')} about ${t}`).join('; ');
  out.push(`Tidal current: ${rep.stage}, ${fmtCur(rep.vThroat, u)} in the throat, ${fmtCur(rep.vBar, u)} over the bar.` + (sl ? ` Slack water: ${sl}.` : ''));
  if (rep.hsBar > 0.05 || rep.blocked) {
    let line = `Waves over the bar about ${fmtH(rep.hsBar, u)} (${f0(rep.period)} s)`;
    if (rep.blocked) line += ': the ebb stops them and they break right across the channel.';
    else if (Math.abs(rep.vBar) >= 0.15 && rep.hsBarSlack > 0.05) {
      const d = rep.hsBar / rep.hsBarSlack - 1;
      const word = rep.vBar < 0 ? 'the ebb' : 'the flood';
      line += `, ${pct(Math.abs(d))} ${d >= 0 ? 'higher' : 'lower'} than at slack water` +
        (d < -0.1 && rep.vBar < 0 ? ' (waves breaking on the ebb seaward of it have lost height)' : '') +
        `. With ${word} the seas are ${pct(Math.abs(rep.steepRatio - 1))} ${rep.steepRatio >= 1 ? 'steeper' : 'less steep'} at their steepest.`;
    } else line += '.';
    out.push(line);
  }
  if (rep.worstX != null && rep.worstSteep >= 0.03) {
    const L = rep.worstHs / rep.worstSteep;
    out.push(`Steepest seas ${pos(rep.worstX, u)}: about ${fmtH(rep.worstHs, u)} with about ${fmtD(L, u)} between crests (steepness 1:${f0(1 / rep.worstSteep)}` +
      (rep.worstSteep >= 0.06 ? '; very steep' : rep.worstSteep >= 0.04 ? '; steep' : '') + ').');
  }
  if (rep.occasional) {
    const [x, hsO, q] = rep.occasional;
    out.push(`Some waves breaking ${pos(x, u)}: about ${fmtH(hsO, u)}, ${pct(q)} of them breaking (more in the sets).`);
  }
  rep.lines.forEach((ln, n) => {
    const where = Math.abs(ln.xOut - ln.xIn) < 30 ? pos(ln.xOut, u) : `from ${pos(ln.xOut, u)} to ${pos(ln.xIn, u)}`;
    out.push(`Breakers ${n + 1}: ${where} in ${fmtH(ln.depth, u)} of water; ${fmtH(ln.hb, u)}, ${ln.kind}.`);
  });
  if (rep.lines.length || rep.occasional) out.push(`Breaking set waves to about ${fmtH(rep.hSet, u)}.`);
  out.push(`Under the keel over the bar in the trough of a set wave: about ${fmtH(Math.max(rep.clearance, 0), u)} (draft ${+(s.draft_ft ?? 3)} ft).`);
  if (rep.chopHs > 0.05) {
    let eff = '';
    if (rep.chopFactor == null) eff = ', breaking where it meets the current at the mouth';
    else if (rep.chopFactor >= 1.1) eff = `, ${pct(rep.chopFactor - 1)} higher where it runs against the flood`;
    else if (rep.chopFactor <= 0.9) eff = `, smoothed ${pct(1 - rep.chopFactor)} where it runs with the ebb`;
    out.push(`Inside: wind chop about ${fmtH(rep.chopHs, u)} (${f1(rep.chopT)} s) from ${f0(rep.windKn)} kn over ${fmtD(rep.chopFetch, u)} of inland water${eff}.`);
  }
  out.push('');
  if (rep.common.length) out.push(...rep.common, '');
  out.push(`ENTERING FROM SEA: ${rep.statusIn}`);
  rep.reasonsIn.filter((r) => !rep.common.includes(r)).forEach((r) => out.push('- ' + r));
  out.push(`- Over the bar you make about ${fmtV(Math.max(rep.sogIn, 0), u)} over the ground at ${f0(s.speed_kn)} kn through the water.`);
  const outer = rep.lines.length ? rep.lines[0].xOut : rep.occasional ? Math.max(rep.occasional[0], rep.worstX || 0) : null;
  if (outer != null) {
    out.push(`- Stop outside the breakers (about ${fmtD(outer + 50, u)} seaward of the throat) and watch several sets. Go in on the back of the last wave of a set, matching its speed; never ride down a face.`);
    out.push('- Keep the stern square to the seas; if a wave is about to overtake you, power up on its back or let it pass under with the stern square.');
  } else {
    out.push('- Even without breakers the swell steepens over the bar: keep the stern square to it and watch astern.');
  }
  if (rep.vThroat < -0.25) out.push('- Ebb: the waves are steeper and you are slower over the bar. The best time to come in is on the flood or at high-water slack.');
  else if (rep.vThroat > 0.25) out.push('- Flood: the current carries you and flattens the waves, but it also pushes the stern; keep steerage way.');
  if (bestIn.length) out.push('- Best times in the next 3 days: ' + bestIn.join('; '));
  out.push('');
  out.push(`LEAVING FROM INLAND: ${rep.statusOut}`);
  rep.reasonsOut.filter((r) => !rep.common.includes(r)).forEach((r) => out.push('- ' + r));
  out.push(`- Over the bar you make about ${fmtV(Math.max(rep.sogOut, 0), u)} over the ground at ${f0(s.speed_kn)} kn through the water.`);
  if (rep.lines.length || rep.occasional) {
    out.push('- Stop inside the throat and watch the bar for several sets. Go as the last wave of a set breaks, take each wave bow-on and square, easing the throttle just before a crest so the bow lifts.');
  }
  if (rep.vThroat < -0.25) out.push('- Ebb: the current hurries you out onto the bar, where it steepens the waves you meet. A strong ebb against a swell is the classic dangerous bar: if in doubt wait for the flood or slack water.');
  else if (rep.vThroat > 0.25) out.push('- Flood: gentler waves on the bar, but slower going against the current.');
  if (bestOut.length) out.push('- Best times in the next 3 days: ' + bestOut.join('; '));
  out.push('');
  out.push(`Tide: ${fmtTide(rep.tide, u)} and ${rep.tideTrend}. Higher water over the bar means more room under the keel and usually gentler breakers.`);
  if (rep.waterC != null) {
    const cold = cToF(rep.waterC) < 60 ? ' Cold water: wear immersion protection and lifejackets.' : '';
    out.push(`Water temperature ${fmtTemp(rep.waterC)}.${cold}`);
  }
  out.push('The current is estimated from the tide outside, scaled to the peak current in Settings. Check NOAA tidal current predictions for this inlet, bar observations and any rough bar advisory, and look at the bar yourself before crossing.');
  rep.notes.forEach((n) => out.push('Note: ' + n));
  return out;
}

// The hourly table's cells at an inlet.
export const INLET_COLUMNS = ['Time', 'Entering', 'Leaving', 'Seas', 'Main swell', 'Bar waves', 'Breakers', 'Set waves',
  'Steeper', 'Current', 'Bar depth', 'Wind kn', 'Tide', 'Water'];

export function rowValuesInlet(beach, hours, k, rep, s, trendWord) {
  const u = s.units, h = hours[k];
  const sw = h.trains.length ? h.trains.reduce((a, b) => (b.height > a.height ? b : a)) : null;
  let eff = '-';
  if (rep.blocked) eff = 'blocked';
  else if (rep.hsBar > 0.05 && Math.abs(rep.vBar) >= 0.15) eff = spct(rep.steepRatio - 1);
  return [
    niceTime(h.time), rep.statusIn, rep.statusOut,
    seasCell(beach.forecast, h.i, u),
    sw ? `${fmtH(sw.height, u)} ${sw.period.toFixed(0)}s ${compass(sw.fromDir)}` : '-',
    rep.blocked && rep.hsBar < 0.05 ? 'breaking' : fmtH(rep.hsBar, u),
    rep.lines.length ? fmtH(rep.hb, u) : '-',
    rep.lines.length ? fmtH(rep.hSet, u) : '-',
    eff,
    fmtCur(rep.vBar, u),
    fmtH(rep.barDepth, u),
    `${rep.windKn.toFixed(0)}G${rep.gustKn.toFixed(0)} ${compass(rep.windFrom)} ${rep.windRel.slice(0, 3)}`,
    `${fmtTide(rep.tide, u).split(' ')[0]} ${trendWord(rep.tideTrend)}`,
    fmtTemp(rep.waterC, true),
  ];
}
