// Offshore sea, swell, wind and sea level forecasts, the grids around the beach for the map
// colours, and place search (Open-Meteo, no key; data CC BY 4.0). Port of marine.py.
import { fetchJSON } from './net.js';

const MARINE_URL = 'https://marine-api.open-meteo.com/v1/marine';
const WEATHER_URL = 'https://api.open-meteo.com/v1/forecast';
const GEOCODE_URL = 'https://geocoding-api.open-meteo.com/v1/search';
const MARINE_VARS = ['wave_height', 'wave_direction', 'wave_period',
  'swell_wave_height', 'swell_wave_direction', 'swell_wave_period',
  'secondary_swell_wave_height', 'secondary_swell_wave_direction', 'secondary_swell_wave_period',
  'wind_wave_height', 'wind_wave_direction', 'wind_wave_period',
  'ocean_current_velocity', 'ocean_current_direction', 'sea_level_height_msl',
  'sea_surface_temperature'];
const WEATHER_VARS = ['wind_speed_10m', 'wind_direction_10m', 'wind_gusts_10m', 'weather_code', 'visibility'];
const KMH = 1 / 3.6;

export class Forecast {
  constructor(o) { Object.assign(this, o); }
  get(name, i) {
    const src = name in this.marine ? this.marine : this.weather;
    const vals = src[name];
    if (!vals || i >= vals.length) return null;
    return vals[i];
  }
}

export async function searchPlaces(name) {
  const { data } = await fetchJSON(GEOCODE_URL, { name, count: 8, language: 'en' }, { ttl: 30 * 86400 });
  return (data.results || []).map((r) => ({
    label: [r.name, r.admin1, r.country].filter(Boolean).join(', '), lat: r.latitude, lon: r.longitude,
  }));
}

export async function getForecast(seaLat, seaLon, shoreLat, shoreLon, days = 7) {
  const m = await fetchJSON(MARINE_URL, {
    latitude: seaLat.toFixed(4), longitude: seaLon.toFixed(4), hourly: MARINE_VARS.join(','),
    timezone: 'auto', forecast_days: days, cell_selection: 'sea',
  }, { ttl: 3600 });
  const hourly = { ...(m.data.hourly || {}) };
  if (!hourly.time || (hourly.wave_height || [null]).every((v) => v == null)) {
    throw new Error('No wave forecast for this location (the wave models may not cover this water body).');
  }
  const w = await fetchJSON(WEATHER_URL, {
    latitude: shoreLat.toFixed(4), longitude: shoreLon.toFixed(4), hourly: WEATHER_VARS.join(','),
    timezone: 'auto', forecast_days: days, wind_speed_unit: 'kn',
  }, { ttl: 3600 });
  const wh = w.data.hourly || {};
  const idx = new Map((wh.time || []).map((t, i) => [t, i]));
  const weather = {};
  for (const v of WEATHER_VARS) weather[v] = hourly.time.map((t) => (idx.has(t) && wh[v] ? wh[v][idx.get(t)] : null));
  if (hourly.ocean_current_velocity) hourly.ocean_current_velocity = hourly.ocean_current_velocity.map((x) => (x == null ? null : x * KMH));
  return new Forecast({
    times: hourly.time, tz: m.data.timezone_abbreviation || m.data.timezone || '',
    cellLat: m.data.latitude, cellLon: m.data.longitude, marine: hourly, weather,
    fetched: m.t, stale: m.stale || w.stale, utcOffset: m.data.utc_offset_seconds || 0,
  });
}

// Arrange a multi-location answer as speed[i][row][col] and dirn[i][row][col] (rows S to N).
function grid(data, lats, lons, times, spKey, dirKey, scale) {
  const n = lats.length, m = lons.length;
  if (!Array.isArray(data) || data.length !== n * m) return null;
  const cols = data.map((d) => {
    const h = d.hourly || {};
    return [new Map((h.time || []).map((t, j) => [t, j])), h[spKey] || [], h[dirKey] || []];
  });
  const speed = [], dirn = [];
  for (const t of times) {
    const sp = [], dr = [];
    for (let r = 0; r < n; r++) { sp.push(new Array(m).fill(null)); dr.push(new Array(m).fill(null)); }
    cols.forEach(([idx, s, dd], k) => {
      const j = idx.get(t);
      if (j !== undefined && j < s.length && s[j] != null) {
        sp[Math.floor(k / m)][k % m] = s[j] * scale;
        dr[Math.floor(k / m)][k % m] = j < dd.length ? dd[j] : null;
      }
    });
    speed.push(sp);
    dirn.push(dr);
  }
  return { lats, lons, speed, dirn };
}

// Weather at 9 x 9 points about 4.5 km apart: wind (kn, from), visibility (m),
// precipitation (mm in the hour), cloud cover (%), air temperature (C).
export async function getWeatherGrids(lat, lon, times, days = 7, n = 9, stepDeg = 0.04) {
  const half = (n - 1) / 2;
  const dlon = stepDeg / Math.max(Math.cos(lat * Math.PI / 180), 0.2);
  const lats = [], lons = [];
  for (let r = 0; r < n; r++) lats.push(+(lat + stepDeg * (r - half)).toFixed(4));
  for (let c = 0; c < n; c++) lons.push(+(lon + dlon * (c - half)).toFixed(4));
  const pts = lats.flatMap((la) => lons.map((lo) => [la, lo]));
  try {
    const { data } = await fetchJSON(WEATHER_URL, {
      latitude: pts.map((p) => p[0].toFixed(4)).join(','), longitude: pts.map((p) => p[1].toFixed(4)).join(','),
      hourly: 'wind_speed_10m,wind_direction_10m,visibility,precipitation,cloud_cover,temperature_2m',
      timezone: 'auto', forecast_days: days, wind_speed_unit: 'kn',
    }, { ttl: 3600, timeout: 120 });
    return {
      wind: grid(data, lats, lons, times, 'wind_speed_10m', 'wind_direction_10m', 1),
      vis: grid(data, lats, lons, times, 'visibility', '-', 1),
      rain: grid(data, lats, lons, times, 'precipitation', '-', 1),
      cloud: grid(data, lats, lons, times, 'cloud_cover', '-', 1),
      air: grid(data, lats, lons, times, 'temperature_2m', '-', 1),
    };
  } catch (e) {
    return {};
  }
}

// Ocean data in the wave/ocean models' ~1/12 degree cells around the beach: current (kn,
// toward), water temperature (C), tide (m), mean wave period (s, from), swell and wind
// wave height (m, from). Cells too near the coast have no values.
export async function getOceanGrids(lat, lon, times, days = 7, n = 9) {
  const step = 1 / 12;
  const half = (n - 1) / 2;
  const clat = (Math.floor(lat / step) + 0.5) * step;
  const clon = (Math.floor(lon / step) + 0.5) * step;
  const lats = [], lons = [];
  for (let r = 0; r < n; r++) lats.push(+(clat + step * (r - half)).toFixed(4));
  for (let c = 0; c < n; c++) lons.push(+(clon + step * (c - half)).toFixed(4));
  const pts = lats.flatMap((la) => lons.map((lo) => [la, lo]));
  try {
    const { data } = await fetchJSON(MARINE_URL, {
      latitude: pts.map((p) => p[0].toFixed(4)).join(','), longitude: pts.map((p) => p[1].toFixed(4)).join(','),
      hourly: 'ocean_current_velocity,ocean_current_direction,sea_surface_temperature,' +
        'sea_level_height_msl,wave_period,wave_direction,swell_wave_height,swell_wave_direction,' +
        'wind_wave_height,wind_wave_direction,wave_height',
      timezone: 'auto', forecast_days: days, cell_selection: 'nearest',
    }, { ttl: 3600, timeout: 120 });
    return {
      current: grid(data, lats, lons, times, 'ocean_current_velocity', 'ocean_current_direction', KMH * 1.94384),
      sst: grid(data, lats, lons, times, 'sea_surface_temperature', '-', 1),
      tide: grid(data, lats, lons, times, 'sea_level_height_msl', '-', 1),
      period: grid(data, lats, lons, times, 'wave_period', 'wave_direction', 1),
      swell: grid(data, lats, lons, times, 'swell_wave_height', 'swell_wave_direction', 1),
      windwave: grid(data, lats, lons, times, 'wind_wave_height', 'wind_wave_direction', 1),
      sea: grid(data, lats, lons, times, 'wave_height', 'wave_direction', 1),
    };
  } catch (e) {
    return {};
  }
}
