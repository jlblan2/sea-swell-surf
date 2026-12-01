"""Reference results from the Windows app's Python model, for tests.html to check the
JavaScript port against:   python tools/make_ref.py   (writes tests/ref.json)

Uses the Python code in ../Sea-Swell-Surf (the original). Synthetic beaches only, so no
network is needed and the numbers never change.
"""
import json
import math
import os
import sys
from datetime import datetime

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.normpath(os.path.join(HERE, ".."))
sys.path.insert(0, os.path.normpath(os.path.join(ROOT, "..", "Sea-Swell-Surf")))
import guidance as gd      # noqa: E402
import surfmodel as sm     # noqa: E402


def planar(slope=1 / 50, bar=None, far=1500, dx=2.0):
    xs = [i * dx for i in range(int(-40 / dx), int(far / dx) + 1)]
    zs = []
    for x in xs:
        z = -x * slope
        if bar:
            xb, hgt, w = bar
            z += hgt * math.exp(-((x - xb) / w) ** 2)
        zs.append(z)
    return xs, zs


def result(r):
    return {
        "lines": [{"xOut": l.x_out, "xIn": l.x_in, "depth": l.depth, "hb": l.hb, "kind": l.kind,
                   "atShore": l.at_shore, "iribarren": l.iribarren} for l in r.lines],
        "vMax": r.v_max, "setBreakX": r.set_break_x, "surfWidth": r.surf_width,
        "shorelineX": r.shoreline_x, "gamma": r.gamma,
        "hsAt": {str(x): next((p.hs for p in r.points if p.x == x), None) for x in (0, 50, 100, 150, 300, 800)},
    }


cases = []
for name, prof, wl, inc in [
    ("planar 1:50, 1 m 10 s straight in", planar(), 0.0, (1.0, 10, 0)),
    ("bar at 150 m, 1.2 m 10 s", planar(bar=(150, 1.4, 25)), 0.0, (1.2, 10, 0)),
    ("bar, low tide", planar(bar=(150, 1.6, 25)), -0.6, (1.0, 10, 0)),
    ("bar, high tide", planar(bar=(150, 1.6, 25)), 0.6, (1.0, 10, 0)),
    ("steep 1:8, 0.8 m 12 s", planar(slope=1 / 8, far=400, dx=1.0), 0.0, (0.8, 12, 0)),
    ("planar, 1.5 m 10 s from 20 deg", planar(), 0.0, (1.5, 10, 20)),
    ("planar, 2.5 m 14 s from -35 deg", planar(), 0.3, (2.5, 14, -35)),
]:
    xs, zs = prof
    r = sm.run_profile(xs, zs, wl, sm.Incident(*inc))
    cases.append({"name": name, "xs": xs, "zs": zs, "wl": wl,
                  "inc": {"hs": inc[0], "period": inc[1], "theta": inc[2]}, "out": result(r)})

trains = [sm.WaveTrain("Primary swell", 1.2, 11, 70), sm.WaveTrain("Secondary swell", 0.6, 8, 40),
          sm.WaveTrain("Wind waves", 0.4, 4, 250)]
comb = sm.combine(trains, 65, 20, 12)

ratings = []
for hb, T, wind, rel, kind, shore, ab in [
    (1.1, 13, 3, "offshore", "spilling", False, "intermediate"),
    (1.1, 13, 18, "onshore", "spilling", False, "intermediate"),
    (0.6, 6, 12, "onshore", "collapsing/surging", True, "intermediate"),
    (1.8, 12, 3, "offshore", "spilling", False, "beginner"),
    (0.9, 9, 8, "cross-shore", "plunging", False, "advanced"),
    (0.5, 10, 6, "offshore", "plunging", True, "beginner"),
]:
    line = sm.BreakLine(150, 100, 1.5, hb, 0.3, 0.02, 0.3, kind, shore)
    rep = gd.Report("GO", [], hb, hb * 1.27, kind, [line], 80, 160, 0.1, 0, wind, wind, 250, rel,
                    "Low", [], 0, 0, 0, 0, 0, 0, 0, "", 0.0, "rising", water_c=22.0, period=T)
    s = dict(gd.DEFAULTS, ability=ab)
    ratings.append({"in": {"hb": hb, "period": T, "wind": wind, "rel": rel, "kind": kind,
                           "atShore": shore, "ability": ab}, "out": list(gd.surf_rating(rep, s))})

ref = {
    "wavenumber": [[T, h, sm.wavenumber(T, h)] for T in (5, 8, 10, 14, 18) for h in (0.3, 2, 10, 40, 300)],
    "celerities": [[T, h, *sm.celerities(T, h)] for T in (6, 12) for h in (1, 5, 25)],
    "transform": [[1.0, 10, th, 30, h2, *sm.transform(1.0, 10, th, 30, h2)] for th in (0, 25, 60) for h2 in (2, 8)],
    "relAngle": [[a, b, sm.rel_angle(a, b)] for a, b in ((70, 65), (350, 10), (245, 65), (10, 350))],
    "combine": {"trains": [t.__dict__ for t in trains], "az": 65, "hModel": 20, "hStart": 12,
                "hs": comb.hs, "period": comb.period, "theta": comb.theta},
    "groupPeriod": [
        [[t.__dict__ for t in g], sm.group_period(g)] for g in (
            [sm.WaveTrain("a", 1.0, 12, 90), sm.WaveTrain("b", 0.6, 11, 100)],
            [sm.WaveTrain("a", 1.0, 12, 90), sm.WaveTrain("b", 0.6, 11, 160)],
            [sm.WaveTrain("a", 1, 8, 88), sm.WaveTrain("b", 0.5, 6.5, 80)])],
    "windRelation": [[w, a, gd.wind_relation(w, a)] for w, a in ((70, 65), (250, 65), (160, 65))],
    "sun": [[29.03, -80.89, "2026-11-27T17:00:00Z",
             gd.sun_elevation(29.03, -80.89, datetime(2026, 11, 27, 17))],
            [-33.89, 151.27, "2026-06-21T02:00:00Z",
             gd.sun_elevation(-33.89, 151.27, datetime(2026, 6, 21, 2))]],
    "ratings": ratings,
    "profiles": cases,
}
os.makedirs(os.path.join(ROOT, "tests"), exist_ok=True)
with open(os.path.join(ROOT, "tests", "ref.json"), "w", encoding="utf-8") as f:
    json.dump(ref, f)
print("wrote tests/ref.json:", len(cases), "profiles,", len(ratings), "ratings")


# ------------------------------------------------------------------ Estuary mode
import estuary as es       # noqa: E402
import surfcast as sc      # noqa: E402
from types import SimpleNamespace as NS   # noqa: E402


def channel(bar_depth=3.0, far=2500, dx=25.0):
    """A straight inlet channel: 6 m deep inside, a bar at 600 m seaward, 12 m offshore."""
    xs = [i * dx for i in range(int(-800 / dx), int(far / dx) + 1)]
    zs = []
    for x in xs:
        if x <= 0:
            z = -6.0
        elif x <= 600:
            z = -6.0 + (6.0 - bar_depth) * x / 600
        else:
            z = -bar_depth - (12.0 - bar_depth) * min(1.0, (x - 600) / 1200)
        zs.append(z)
    return xs, zs


def chan_result(r):
    return {
        "lines": [{"xOut": l.x_out, "xIn": l.x_in, "hb": l.hb, "kind": l.kind} for l in r.lines],
        "setBreakX": r.set_break_x, "blockedX": r.blocked_x,
        "hsAt": {str(x): next((p.hs for p in r.points if p.x == x), None)
                 for x in (-400, -100, 0, 300, 600, 900, 1500)},
        "qbAt": {str(x): next((p.qb for p in r.points if p.x == x), None) for x in (0, 300, 600, 900)},
    }


channels = []
for name, bd, inc, U, wide in [
    ("slack, 1 m 9 s", 3.0, (1.0, 9.0, 0.0), 0.0, False),
    ("ebb 1 m/s, 1 m 9 s", 3.0, (1.0, 9.0, 0.0), -1.0, False),
    ("flood 1 m/s, 1 m 9 s", 3.0, (1.0, 9.0, 0.0), 1.0, False),
    ("strong ebb, shallow bar, 1.2 m 8 s", 2.5, (1.2, 8.0, 0.0), -2.0, False),
    ("ebb blocks 3 s chop", 3.0, (0.5, 3.0, 0.0), -1.8, False),
    ("ebb with widths inside", 3.0, (1.0, 9.0, 0.0), -0.8, True),
]:
    xs, zs = channel(bd)
    widths = [(200 + max(0.0, -x) * 0.5) if x <= 0 else None for x in xs] if wide else None
    r = sm.run_channel(xs, zs, 0.0, sm.Incident(*inc), [U] * len(xs), widths, open_w=1000.0)
    channels.append({"name": name, "xs": xs, "zs": zs, "U": U, "widths": widths,
                     "inc": {"hs": inc[0], "period": inc[1], "theta": inc[2]}, "out": chan_result(r)})


def woc(T, h, U):
    r = sm.wave_on_current(T, h, U)
    return list(r) if r else None


lv = [0.5 * math.cos(2 * math.pi * t / 12.42) for t in range(72)]

# a synthetic inlet with a forecast, run through the whole bar guidance
xs, zs = channel(3.0)
widths = [300.0 if x <= 0 else None for x in xs]
areas = [300.0 * -z if x <= 0 else (1000.0 * -z if x <= 1000 else None) for x, z in zip(xs, zs)]
lat0, lon0 = 29.0, -80.9
path = [(lat0, lon0 + x / (111320 * math.cos(math.radians(lat0)))) for x in xs]
mark = es.Mark("Test Inlet Lighted Buoy 2", lat0, lon0 + 1800 / 97000, "lateral", 11.0)
inl = es.Inlet(lat0, lon0, 90.0, 300.0, 1800.0, 6.0, list(xs), list(zs), widths, areas, 600.0, -3.0,
               {270: (3000.0, 2.0), 280: (2500.0, 2.0), 260: (2000.0, 1.5)}, 1000.0, 1800.0, 300.0, "")
inl.path, inl.pick, inl.pick_x, inl.marker, inl.marker_x = path, path[0], xs[0], mark, 1800.0
N = 48
times = [f"2026-12-0{1 + h // 24}T{h % 24:02d}:00" for h in range(N)]
series = {
    "sea_level_height_msl": [0.6 * math.cos(2 * math.pi * (h - 3) / 12.42) for h in range(N)],
    "swell_wave_height": [0.25 + 0.9 * abs(math.sin(h / 9)) for h in range(N)],
    "swell_wave_period": [10.0] * N, "swell_wave_direction": [85.0] * N,
    "secondary_swell_wave_height": [0.2] * N, "secondary_swell_wave_period": [7.0] * N,
    "secondary_swell_wave_direction": [60.0] * N,
    "wind_wave_height": [0.25] * N, "wind_wave_period": [4.0] * N, "wind_wave_direction": [100.0] * N,
    "wave_height": [1.4] * N,
    "wind_speed_10m": [8 + 10 * abs(math.sin(h / 7)) for h in range(N)],
    "wind_gusts_10m": [12 + 12 * abs(math.sin(h / 7)) for h in range(N)],
    "wind_direction_10m": [(270 + 40 * h) % 360 for h in range(N)],
    "sea_surface_temperature": [14.0] * N,
}
fc = NS(times=times, utc_offset=-18000, get=lambda name, i: series.get(name, [None] * N)[i])
shore = NS(lat=lat0, lon=lon0, offshore_az=90.0, coarse=False, note="")
tr = NS(xs=list(xs), zs=list(zs), lat=lat0, lon=lon0, offset_m=0.0)
bch = NS(shore=shore, transects=[tr], forecast=fc, h_model=20.0, inlet=inl, v0=[])
bch.trims = [sc.inlet_trim(inl, 20.0)]
settings = dict(gd.DEFAULTS, peak_kn=2.5, lag_min=45.0, draft_ft=4.0, boat_ft=22, limit_ft=4)
sc.tidal_currents(bch, settings["peak_kn"], settings["lag_min"])
hrs = [sc.run_hour(bch, i) for i in range(N)]
reps = [gd.bar_report(bch, hrs, k, settings) for k in range(N)]
bar_cases = []
pairs = [(q.status_in, q.status_out) for q in reps]
for k in sorted({pairs.index(p) for p in set(pairs)} | {0, 20}):
    bar_cases.append({"k": k, "statusIn": reps[k].status_in, "statusOut": reps[k].status_out,
                      "text": gd.bar_text(bch, reps[k], settings,
                                          gd.bar_windows(bch, hrs, reps, k, "in"),
                                          gd.bar_windows(bch, hrs, reps, k, "out"))})

ref["estuary"] = {
    "waveOnCurrent": [[T, h, U, woc(T, h, U)] for T in (3, 6, 10) for h in (2, 8, 30)
                      for U in (-1.6, -0.8, 0.0, 0.7, 1.5)],
    "currentFactor": [[T, h, U, list(sm.current_factor(T, h, U))] for T in (4, 10) for h in (3, 8)
                      for U in (-1.0, 0.8)],
    "channels": channels,
    "throatCurrents": {"levels": lv, "peak": 1.0, "lag": 45.0, "out": es.throat_currents(lv, 1.0, 45.0)},
    "fetchWaves": [[w, f, d, list(es.fetch_waves(w, f, d))] for w, f, d in
                   ((10, 2000, 3), (10, 10000, 3), (18, 5000, 1.5), (0.2, 2000, 3))],
    "resample": {"path": [[0, 0], [300, 0], [300, 200]],
                 "out": [list(p) for p in es._resample([(0, 0), (300, 0), (300, 200)], 25.0)]},
    "inlet": {
        "lat": inl.lat, "lon": inl.lon, "seawardAz": inl.seaward_az, "width": inl.width,
        "area": inl.area, "depth": inl.depth, "xs": inl.xs, "zs": inl.zs, "widths": inl.widths,
        "areas": inl.areas, "barX": inl.bar_x, "barZ": inl.bar_z,
        "fetch": {str(k): list(v) for k, v in inl.fetch.items()}, "openW": inl.open_w,
        "areaMin": inl.area_min, "widthMin": inl.width_min, "note": "", "path": [list(p) for p in path],
        "pick": list(path[0]), "pickX": inl.pick_x,
        "marker": {"name": mark.name, "lat": mark.lat, "lon": mark.lon, "kind": mark.kind,
                   "depth": mark.depth},
        "markerX": inl.marker_x},
    "forecast": {"times": times, "utcOffset": -18000, "series": series},
    "settings": settings,
    "channelCurrent": {"v0": -1.2, "wl": 0.3, "out": es.channel_current(inl, -1.2, 0.3)},
    "trim": bch.trims[0], "endX": inl.end_x,
    "statuses": [[r.status_in, r.status_out] for r in reps],
    "bar": bar_cases,
}
with open(os.path.join(ROOT, "tests", "ref.json"), "w", encoding="utf-8") as f:
    json.dump(ref, f)
print("estuary:", len(channels), "channels,", len(bar_cases), "bar texts")
