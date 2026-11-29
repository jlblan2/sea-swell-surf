// Sea-Swell-Surf for phones: wiring of the screens. The model, data and text are in the
// other modules (ports of the Windows app).
import { loadBeach, runAll } from './surfcast.js';
import { searchPlaces } from './marine.js';
import * as gd from './guidance.js';
import { compass } from './geo.js';
import { MapView, LAYERS } from './mapview.js';
import { ProfileView } from './profile.js';
import { pruneCache } from './net.js';

const VERSION = '1.0';
const $ = (id) => document.getElementById(id);
const STATUS_COLOURS = {
  'NO SURF': '#d9f2e3', GO: '#d9f2e3', CAUTION: '#fff1c2', 'NO-GO': '#f8d0cc',
  FLAT: '#ececec', POOR: '#f1e4d4', FAIR: '#fff1c2', GOOD: '#d9f2e3', 'VERY GOOD': '#a9e0bd', 'TOO BIG': '#f8d0cc',
};
const TREND = { rising: 'rise', falling: 'fall', 'near slack': 'slack' };

// ---------------------------------------------------------------- settings
const SKEY = 'sss.settings';
const s = { ...gd.DEFAULTS, offshore_az: '' };
try { Object.assign(s, JSON.parse(localStorage.getItem(SKEY) || '{}')); } catch (e) { /* defaults */ }
const save = () => { try { localStorage.setItem(SKEY, JSON.stringify(s)); } catch (e) { /* private mode */ } };

let beach = null, hours = [], reports = [], k = 0, busy = false;
// read-only view of the loaded forecast, for tools/shot.html (the manual's screenshots)
window.sss = { get beach() { return beach; }, get hours() { return hours; }, select: (j) => select(j) };

// ---------------------------------------------------------------- status line
function status(text, kind = '') {
  const el = $('status');
  el.textContent = text;
  el.className = 'status ' + kind;
}

// ---------------------------------------------------------------- tabs
let tab = 'map';
function showTab(name) {
  tab = name;
  document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('active', t.id === 'tab-' + name));
  document.querySelectorAll('.tabbar button').forEach((b) => b.classList.toggle('active', b.dataset.tab === name));
  $('hourBar').hidden = !beach || name === 'settings';
  if (name === 'map') mapView.map.invalidateSize();
  if (name === 'profile' && beach) profile.draw();
  if (name === 'hours') scrollRow();
}
document.querySelectorAll('.tabbar button').forEach((b) => b.addEventListener('click', () => showTab(b.dataset.tab)));

// ---------------------------------------------------------------- map and profile
const mapView = new MapView($('map'), (lat, lon) => pick(lat, lon));
const profile = new ProfileView($('profile'), (j) => select(j));
LAYERS.forEach((name) => { const o = document.createElement('option'); o.textContent = name; $('layer').appendChild(o); });
$('layer').value = localStorage.getItem('sss.layer') || 'Wave heights';
mapView.setLayer($('layer').value);
$('layer').addEventListener('change', () => {
  mapView.setLayer($('layer').value);
  try { localStorage.setItem('sss.layer', $('layer').value); } catch (e) { /* fine */ }
});
// The Seabed button: the offshore-to-beach cross-section (the Profile tab's drawing, without
// the tide curve) in a panel under the map, so the map and the seabed show together.
const seabed = new ProfileView($('seabed'), (j) => select(j));
function showSeabed(on) {
  $('seabedPanel').hidden = !on;
  $('seabedBtn').classList.toggle('on', on);
  $('seabedBtn').setAttribute('aria-pressed', String(on));
  try { localStorage.setItem('sss.seabed', on ? '1' : ''); } catch (e) { /* fine */ }
  mapView.map.invalidateSize();
  if (on) seabed.draw();
}
let seabedOn = false;
try { seabedOn = localStorage.getItem('sss.seabed') === '1'; } catch (e) { /* fine */ }
showSeabed(seabedOn);
$('seabedBtn').addEventListener('click', () => showSeabed($('seabedPanel').hidden));
$('infoBtn').addEventListener('click', () => { $('beachInfo').hidden = !$('beachInfo').hidden; mapView.map.invalidateSize(); });
$('whichProfile').addEventListener('change', () => { profile.which = seabed.which = +$('whichProfile').value; profile.draw(); seabed.draw(); });
$('reach').addEventListener('change', () => { profile.reach = $('reach').value; profile.draw(); });

// ---------------------------------------------------------------- loading a beach
async function pick(lat, lon) {
  if (busy) return;
  $('places').hidden = true;
  await load(lat, lon);
}

async function load(lat, lon) {
  busy = true;
  status('Finding the beach…', 'busy');
  try {
    const az = s.offshore_az === '' || s.offshore_az == null ? null : +s.offshore_az;
    const b = await loadBeach(lat, lon, az, (msg) => status(msg, 'busy'));
    status('Working out the surf for every hour…', 'busy');
    const hs = await runAll(b);
    beach = b; hours = hs;
    try { localStorage.setItem('sss.last', JSON.stringify({ lat, lon })); } catch (e) { /* fine */ }
    mapView.setBeach(beach);
    mapView.centre(beach.shore.lat, beach.shore.lon, Math.max(mapView.map.getZoom(), 15));
    $('whichProfile').innerHTML = '';
    beach.transects.forEach((t, j) => {
      const o = document.createElement('option');
      o.value = j; o.textContent = gd.sideName(t.offsetM, beach.shore.offshoreAz).replace(/^./, (c) => c.toUpperCase());
      $('whichProfile').appendChild(o);
    });
    profile.which = seabed.which = gd.midIndex(beach);
    $('whichProfile').value = profile.which;
    beachInfo();
    fillTable(true);
    const fc = beach.forecast;
    const age = fc.stale ? ' OFFLINE: showing the last forecast downloaded.' : '';
    status(`Forecast ready: ${hours.length} hours. Times are local at the beach (${fc.tz}).${age}`, fc.stale ? 'err' : '');
    beach.gridsReady.then(() => mapView.redraw());
    mapView.redraw();
  } catch (e) {
    status('Could not forecast here: ' + (e.message || e), 'err');
  } finally {
    busy = false;
  }
}

function beachInfo() {
  const sh = beach.shore;
  const el = $('beachInfo');
  el.textContent = `Beach at ${sh.lat.toFixed(5)}, ${sh.lon.toFixed(5)}, facing ${compass(sh.offshoreAz)} ` +
    `(${sh.offshoreAz.toFixed(0)}° true out to sea).\nSeabed: ${sh.source}. Sandbars move with every storm, ` +
    `so a survey that is years old may not match today's bars.\n${beach.cellNote}` + (sh.note ? '\n\n' + sh.note : '');
  el.style.whiteSpace = 'pre-wrap';
  el.classList.toggle('warn', sh.coarse);
  if (sh.coarse) el.hidden = false;
}

// ---------------------------------------------------------------- the hourly table
const COLUMNS = ['Time', 'Status', 'Sea', 'Main swell', 'Breakers', 'Set waves', 'Type', 'Lines', 'Surf zone',
  'Longshore', 'Wind kn', 'Tide', 'Water', 'Rip risk'];

function rowValues(j) {
  const rep = reports[j], h = hours[j], u = s.units, fc = beach.forecast;
  const sea = fc.get('wave_height', h.i);
  const sw = h.trains.length ? h.trains.reduce((a, b) => (b.height > a.height ? b : a)) : null;
  const L = rep.lines.length;
  return [
    gd.niceTime(h.time),
    s.mode === 'surf' ? rep.surf : rep.status,
    sea != null ? gd.fmtH(sea, u) : '-',
    sw ? `${gd.fmtH(sw.height, u)} ${sw.period.toFixed(0)}s ${compass(sw.fromDir)}` : '-',
    L ? gd.fmtH(rep.hb, u) : '-',
    L ? gd.fmtH(rep.hSet, u) : '-',
    L ? rep.kind.replace('collapsing/surging', 'surging') : '-',
    String(L),
    L ? gd.fmtD(rep.surfWidth, u) : '-',
    rep.current >= 0.05 ? `${gd.fmtV(rep.current, u)} ${compass(rep.currentTo)}` : '-',
    `${rep.windKn.toFixed(0)}G${rep.gustKn.toFixed(0)} ${compass(rep.windFrom)} ${rep.windRel.slice(0, 3)}`,
    `${gd.fmtTide(rep.tide, u).split(' ')[0]} ${TREND[rep.tideTrend] || rep.tideTrend}`,
    gd.fmtTemp(rep.waterC, true),
    rep.rip,
  ];
}

function beachNow() {
  // the forecast's local times are at the beach, which may not be where the phone is
  const d = new Date(Date.now() + beach.forecast.utcOffset * 1000);
  return d.toISOString().slice(0, 13) + ':00';
}

function fillTable(jumpToNow) {
  if (!beach) return;
  reports = hours.map((_, j) => gd.report(beach, hours, j, s));
  const surf = s.mode === 'surf';
  const head = $('hours').tHead, body = $('hours').tBodies[0];
  head.innerHTML = '<tr>' + COLUMNS.map((c, i) => `<th>${i === 1 && surf ? 'Surf' : i === 11 ? `Tide ${s.units === 'US' ? 'ft' : 'm'}` : c}</th>`).join('') + '</tr>';
  const frag = document.createDocumentFragment();
  hours.forEach((_, j) => {
    const tr = document.createElement('tr');
    const shown = surf ? reports[j].surf : reports[j].status;
    const bg = STATUS_COLOURS[shown] || '#fff';
    tr.dataset.k = j;
    for (const v of rowValues(j)) { const td = document.createElement('td'); td.textContent = v; td.style.background = bg; tr.appendChild(td); }
    tr.addEventListener('click', () => select(j));
    frag.appendChild(tr);
  });
  body.innerHTML = '';
  body.appendChild(frag);
  $('reportTabName').textContent = surf ? 'Surf report' : 'Guidance';
  $('hourSlider').max = hours.length - 1;
  let start = k;
  if (jumpToNow) {
    const now = beachNow();
    start = hours.findIndex((h) => h.time >= now);
    if (start < 0) start = 0;
  }
  $('hourBar').hidden = tab === 'settings';
  select(Math.min(start, hours.length - 1));
}

function scrollRow() {
  const tr = $('hours').tBodies[0].children[k];
  if (tr && tab === 'hours') tr.scrollIntoView({ block: 'center' });
}

// ---------------------------------------------------------------- one hour
function select(j) {
  if (!beach || j < 0 || j >= hours.length) return;
  k = j;
  const rep = reports[k], h = hours[k], u = s.units, surf = s.mode === 'surf';
  const shown = surf ? rep.surf : rep.status;
  $('hourLabel').textContent = `${gd.niceTime(h.time)}   ${surf ? 'Surf: ' : ''}${shown}`;
  $('hourLabel').style.background = STATUS_COLOURS[shown] || '#fff';
  $('hourSlider').value = k;
  const rows = $('hours').tBodies[0].children;
  [...rows].forEach((tr) => tr.classList.toggle('sel', +tr.dataset.k === k));
  scrollRow();
  profile.show(beach, hours, k, u);
  seabed.show(beach, hours, k, u);
  mapView.setHour(mapData(rep, h));
  report(rep, h, surf, shown);
}

function mapData(rep, h) {
  const fc = beach.forecast, u = s.units;
  const sorted = beach.transects.map((t, j) => [t, beach.trims[j], h.results[j]]).sort((a, b) => a[0].offsetM - b[0].offsetM);
  const rows = (fn) => sorted.map(([t, n, r]) => [t.lat, t.lon, Math.min(t.xs[n], 1500), fn(t, n, r)]);
  const flat = (v) => (t, n) => [[0, v], [Math.min(t.xs[n], 1500), v]];
  return {
    time: gd.niceTime(h.time), i: h.i, units: u,
    surfM: rep.surfWidth, windFrom: rep.windFrom, windKn: rep.windKn, gustKn: rep.gustKn,
    curMs: rep.current, curTo: rep.currentTo, curText: `${gd.fmtV(rep.current, u)} to ${compass(rep.currentTo)}`,
    waterC: rep.waterC,
    swells: h.trains.filter((t) => t.name !== 'Wind waves').sort((a, b) => b.height - a.height).slice(0, 2).map((t) => ({
      from: t.fromDir, ft: t.height * gd.FT,
      text: `${t.name} ${gd.fmtH(t.height, u)} ${t.period.toFixed(0)} s from ${compass(t.fromDir)} (${t.fromDir.toFixed(0)}°)`,
    })),
    hsRows: rows((t, n, r) => (r ? r.points.map((p) => [p.x, p.hs]) : [])),
    curRows: rows((t, n, r) => (r ? r.points.filter((p) => p.h > 0.05).map((p) => [p.x, Math.abs(p.v) * gd.KN]) : [])),
    tideRows: rows(flat(h.wl)),
    periodRows: rows(flat(fc.get('wave_period', h.i) || 0)),
    swellRows: rows(flat(fc.get('swell_wave_height', h.i) || 0)),
    windwaveRows: rows(flat(fc.get('wind_wave_height', h.i) || 0)),
  };
}

function report(rep, h, surf, shown) {
  $('banner').textContent = `${gd.niceTime(h.time)}   ${surf ? 'Surf: ' : ''}${shown}`;
  $('banner').style.background = STATUS_COLOURS[shown] || '#fff';
  const u = s.units;
  const sea = 'Sea arriving: ' + h.trains.map((t) => `${t.name} ${gd.fmtH(t.height, u)} ${t.period.toFixed(0)} s from ${compass(t.fromDir)} (${t.fromDir.toFixed(0)}°)`).join('; ');
  let lines;
  if (surf) {
    lines = [...gd.surfText(beach, rep, s, gd.bestWindows(beach, hours, reports, k)), '', sea];
  } else {
    lines = [...rep.reasons, '', sea];
    const blocked = h.incs.length ? h.incs[0].trains.filter((d) => !d.reaches).map((d) => d.train.name) : [];
    if (blocked.length) lines.push('Heading away from this beach (no surf from them): ' + blocked.join(', '));
    lines.push(`Wind ${rep.windKn.toFixed(0)} kn gusting ${rep.gustKn.toFixed(0)} from ${compass(rep.windFrom)}, ${rep.windRel}. Rip current risk: ${rep.rip}` +
      (rep.ripWhy.length ? ` (${rep.ripWhy.join(', ')})` : ''));
    rep.lines.forEach((ln, n) => {
      const where = ln.atShore ? 'shorebreak' : 'bar';
      const inner = ln.atShore ? "the water's edge" : gd.fmtD(ln.xIn, u) + ' off the beach';
      lines.push(`Break line ${n + 1} (${where}): from ${gd.fmtD(ln.xOut, u)} off the beach to ${inner} in ${gd.fmtH(ln.depth, u)} of water; ` +
        `breakers ${gd.fmtH(ln.hb, u)}, ${ln.kind} (surf similarity ${ln.iribarren.toFixed(2)}, bottom slope 1:${(1 / ln.slope).toFixed(0)}).`);
    });
    lines.push('', ...gd.adviceText(beach, rep, s));
  }
  const el = $('report');
  el.innerHTML = '';
  for (const line of lines) {
    const p = document.createElement('div');
    p.textContent = line || ' ';
    if (/^(DEPARTING|APPROACHING|Best daylight)/.test(line)) p.className = 'head';
    el.appendChild(p);
  }
}

// ---------------------------------------------------------------- hour bar
$('prevHour').addEventListener('click', () => select(k - 1));
$('nextHour').addEventListener('click', () => select(k + 1));
$('hourSlider').addEventListener('input', () => select(+$('hourSlider').value));

// ---------------------------------------------------------------- search and GPS
function parseLatLon(text) {
  const t = text.replace(/,/g, ' ').toUpperCase().trim().split(/\s+/);
  if (t.length !== 2) return null;
  const out = t.map((p) => {
    const sign = /[SW]$/.test(p) ? -1 : 1;
    const v = parseFloat(p.replace(/[NSEW]$/, ''));
    return isFinite(v) ? sign * v : NaN;
  });
  return out.some(isNaN) ? null : out;
}

$('searchForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  $('place').blur();
  const text = $('place').value.trim();
  if (!text) return;
  const ll = parseLatLon(text);
  if (ll) { showTab('map'); mapView.centre(ll[0], ll[1], 16); pick(ll[0], ll[1]); return; }
  status(`Searching for ${text}…`, 'busy');
  try {
    const places = await searchPlaces(text);
    if (!places.length) { status('Nothing found by that name.', 'err'); return; }
    status('Pick the place, then tap right on the beach.');
    if (places.length === 1) { goPlace(places[0]); return; }
    const box = $('places');
    box.innerHTML = '';
    places.forEach((p) => {
      const b = document.createElement('button');
      b.type = 'button'; b.textContent = p.label;
      b.addEventListener('click', () => goPlace(p));
      box.appendChild(b);
    });
    box.hidden = false;
  } catch (err) {
    status('Search failed: ' + (err.message || err), 'err');
  }
});

function goPlace(p) {
  $('places').hidden = true;
  showTab('map');
  mapView.centre(p.lat, p.lon, 14);
  status(`${p.label}: zoom in and tap right on the water's edge to forecast that beach.`);
}

$('gpsBtn').addEventListener('click', () => {
  if (!navigator.geolocation) { status('This phone has no location service.', 'err'); return; }
  status('Finding your location…', 'busy');
  navigator.geolocation.getCurrentPosition((pos) => {
    showTab('map');
    mapView.centre(pos.coords.latitude, pos.coords.longitude, 16);
    status("Tap right on the water's edge to forecast that beach.");
  }, (err) => status('Location not available: ' + err.message, 'err'), { enableHighAccuracy: true, timeout: 20000 });
});

// ---------------------------------------------------------------- settings
function seg(id, key) {
  const el = $(id);
  const paint = () => el.querySelectorAll('.seg-btn').forEach((b) => b.classList.toggle('on', b.dataset.v === s[key]));
  el.querySelectorAll('.seg-btn').forEach((b) => b.addEventListener('click', () => { s[key] = b.dataset.v; paint(); applied(); }));
  paint();
}
function applied() {
  save();
  $('boatCard').hidden = s.mode === 'surf';
  $('surfCard').hidden = s.mode !== 'surf';
  if (beach) fillTable(false);
}
seg('modeSeg', 'mode');
seg('abilitySeg', 'ability');
seg('unitsSeg', 'units');
for (const key of ['boat_ft', 'speed_kn', 'limit_ft']) {
  $(key).value = s[key];
  $(key).addEventListener('change', () => {
    const v = parseFloat($(key).value);
    if (isFinite(v) && v > 0) { s[key] = v; applied(); } else $(key).value = s[key];
  });
}
$('offshore_az').value = s.offshore_az;
$('offshore_az').addEventListener('change', () => {
  const v = $('offshore_az').value.trim();
  s.offshore_az = v === '' ? '' : String(((parseFloat(v) % 360) + 360) % 360);
  $('offshore_az').value = s.offshore_az;
  save();
});
$('reloadBtn').addEventListener('click', () => {
  const last = beach ? { lat: beach.shore.lat, lon: beach.shore.lon } : JSON.parse(localStorage.getItem('sss.last') || 'null');
  if (last) { showTab('map'); load(last.lat, last.lon); }
});
$('disclaimerBtn').addEventListener('click', () => window.showDisclaimer && window.showDisclaimer());
$('clearBtn').addEventListener('click', async () => {
  try { await caches.delete('sssdata'); await caches.delete('ssstiles'); } catch (e) { /* none */ }
  status('Downloaded forecasts, seabed data and map pictures cleared.');
});
$('version').textContent = `Version ${VERSION}. Copyright © 2026 N. Tesla, Inc. All rights reserved.`;
applied();

// ---------------------------------------------------------------- start
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
pruneCache().catch(() => {});
try {
  const last = JSON.parse(localStorage.getItem('sss.last') || 'null');
  if (last) { mapView.centre(last.lat, last.lon, 15); load(last.lat, last.lon); }
} catch (e) { /* first use */ }
