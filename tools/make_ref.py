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
