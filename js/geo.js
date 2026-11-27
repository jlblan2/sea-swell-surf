// Local flat-earth geometry around a beach (good to a few metres over a few km).
export const M_PER_DEG = 111320.0;
const RAD = Math.PI / 180;

export function offset(lat, lon, eastM, northM) {
  return [lat + northM / M_PER_DEG, lon + eastM / (M_PER_DEG * Math.cos(lat * RAD))];
}

export function toLocal(lat0, lon0, lat, lon) {
  return [(lon - lon0) * M_PER_DEG * Math.cos(lat0 * RAD), (lat - lat0) * M_PER_DEG];
}

// (east, north) unit vector for a compass bearing
export function unit(az) {
  return [Math.sin(az * RAD), Math.cos(az * RAD)];
}

const POINTS = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE',
  'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
export function compass(az) {
  return POINTS[Math.floor((((az % 360) + 360) % 360) / 22.5 + 0.5) % 16];
}

// Python-style modulo (always non-negative for a positive divisor)
export function mod(a, n) {
  return ((a % n) + n) % n;
}
