// Turns the model's numbers into a surf report, boat guidance and a surfing rating for one
// hour. Port of guidance.py.
import { G, relAngle, groupPeriod } from './surfmodel.js';
import { compass, mod } from './geo.js';

export const FT = 3.28084;
export const KN = 1.94384;
export const YD = 1.09361;

export const DEFAULTS = {
  boat_ft: 25, speed_kn: 10, limit_ft: 4, units: 'US', mode: 'boat', ability: 'intermediate',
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
