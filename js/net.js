// Downloads with an offline cache (Cache Storage, kept per entry with the time it was fetched).
// Returns {data, t, stale}: stale is true only when the download failed and an older copy
// was used instead.
const DATA_CACHE = 'sssdata';     // not 'sss-v…', so the service worker never deletes it

function query(params) {
  const keys = Object.keys(params || {}).sort();
  return keys.map((k) => encodeURIComponent(k) + '=' + encodeURIComponent(params[k])).join('&');
}

async function cacheKey(text) {
  try {
    const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
    const hex = [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
    return 'https://sss.cache/' + hex;
  } catch (e) {
    return 'https://sss.cache/' + encodeURIComponent(text).slice(0, 1800);
  }
}

async function openCache() {
  try { return 'caches' in self ? await caches.open(DATA_CACHE) : null; } catch (e) { return null; }
}

export async function fetchJSON(url, params, { post = false, ttl = 3600, timeout = 30 } = {}) {
  const q = query(params);
  const key = await cacheKey((post ? 'POST ' : 'GET ') + url + '?' + q);
  const cache = await openCache();
  let cached = null;
  if (cache) {
    try {
      const r = await cache.match(key);
      if (r) cached = await r.json();
    } catch (e) { cached = null; }
  }
  if (cached && ttl && Date.now() / 1000 - cached.t < ttl) return { data: cached.data, t: cached.t, stale: false };
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeout * 1000);
  try {
    const resp = post
      ? await fetch(url, { method: 'POST', body: q, signal: ctl.signal,
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' } })
      : await fetch(q ? url + '?' + q : url, { signal: ctl.signal });
    if (!resp.ok) {
      let msg = resp.status + ' ' + resp.statusText;
      try { const j = await resp.json(); if (j && j.reason) msg = j.reason; } catch (e) { /* plain error */ }
      throw new Error(msg);
    }
    const data = await resp.json();
    const t = Date.now() / 1000;
    if (cache) {
      try { await cache.put(key, new Response(JSON.stringify({ t, data }), { headers: { 'Content-Type': 'application/json' } })); } catch (e) { /* storage full: carry on */ }
    }
    return { data, t, stale: false };
  } catch (e) {
    if (cached) return { data: cached.data, t: cached.t, stale: true };
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

// Remove downloaded data older than maxAge seconds (keeps the phone's storage tidy).
export async function pruneCache(maxAge = 200 * 86400) {
  const cache = await openCache();
  if (!cache) return;
  const now = Date.now() / 1000;
  for (const req of await cache.keys()) {
    try {
      const j = await (await cache.match(req)).json();
      if (now - j.t > maxAge) await cache.delete(req);
    } catch (e) { await cache.delete(req); }
  }
}
