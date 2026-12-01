# Sea-Swell-Surf (phone app)

Phone version (installable web app / PWA) of the Sea-Swell-Surf Windows app. It forecasts
the sea, swell and surf on any beach, hour by hour for 7 days, for boats going out through
and coming in through the surf, and for surfers. In Estuary mode (Settings > Location type)
it forecasts an inlet's bar instead, for boats entering from sea and leaving from inland, along
the channel from its outer marker (sea buoy) in to the point tapped. Runs on iPhone and
Android; see INSTALL.txt.

Live at https://jlblan2.github.io/sea-swell-surf/

## How it relates to the Windows app

The model is a line-for-line JavaScript port of the Windows app's Python code in
`../Sea-Swell-Surf`:

| Python          | JavaScript       | What                                              |
|-----------------|------------------|---------------------------------------------------|
| surfmodel.py    | js/surfmodel.js  | nearshore wave model, breaking, longshore current |
| bathy.py        | js/bathy.js      | NOAA seabed data, finding the beach, profiles     |
| marine.py       | js/marine.js     | Open-Meteo forecasts and the map grids            |
| surfcast.py     | js/surfcast.js   | runs the model for every hour                     |
| estuary.py      | js/estuary.js    | inlets: chart buoys, the channel route, bar, tidal current |
| guidance.py     | js/guidance.js   | status, surf rating, report text                  |
| netio.py        | js/net.js        | downloads and offline cache                       |
| sea_swell_surf.py | js/app.js, js/mapview.js, js/profile.js | the screens   |

`tests.html` checks the port against reference results from the Python model
(`tests/ref.json`, written by `python tools/make_ref.py`). When the Python model changes,
make the same change here, rerun `make_ref.py` and open `tests.html`: everything must pass.

## Data (all free, no keys, all allow use straight from a phone browser)

- Seabed: NOAA NCEI DEM_all `getSamples` (CUDEM ~3 m on US coasts, ETOPO 2022 elsewhere)
- Sea, swell, tide, currents, water temperature: Open-Meteo Marine (CC BY 4.0)
- Wind, visibility, rain, cloud, air temperature: Open-Meteo Forecast (CC BY 4.0)
- Map: Esri World Imagery tiles
- Channel buoys (Estuary mode): NOAA ENC Direct (`encdirect.noaa.gov`), buoy and beacon layers

The map colour grids (81 points each) are fetched in the background after the forecast is
shown: Open-Meteo counts each point against its free limits and slows down busy callers.

## Files

- `index.html`, `style.css`, `js/` — the app
- `sw.js` — offline support. Its cache is `sss-v<N>`: bump N to ship an update. It deletes only
  its own old `sss-v` caches (all the jlblan2.github.io apps share one origin) and never the
  downloaded data (`sssdata`) or map pictures (`ssstiles`).
- `disclaimer.js`, `LICENSE` — shared with the other apps
- `vendor/leaflet` — Leaflet 1.9.4, kept here so the map works offline
- `tools/make_icons.py` — draws the icons; `tools/make_ref.py` — test references
- `Sea-Swell-Surf Users Manual` (.pdf/.docx/.doc) — the phone manual, linked from Settings > About
  and kept offline by the service worker. Rebuild: serve the folder on port 8480, then
  `python tools/shoot.py` (headless Edge photographs each scene of `tools/shot.html`) and
  `python tools/make_guide.py` (python-docx, Pillow, LibreOffice for .doc/.pdf). Bump the
  `sss-v` cache in sw.js when the PDF changes.

Copyright (c) 2026 N. Tesla, Inc. All rights reserved. See LICENSE.
