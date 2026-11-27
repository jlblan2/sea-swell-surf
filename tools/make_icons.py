"""Draw the app icons:  python tools/make_icons.py   (needs Pillow)

A breaking wave over a sandbar on a dark sea-blue square. Everything important sits inside the
middle 80 % so phones can crop it to a circle or rounded square ("maskable")."""
import math
import os

from PIL import Image, ImageDraw

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.normpath(os.path.join(HERE, "..", "icons"))


def icon(size):
    s = size * 4                                  # draw big, shrink for smooth edges
    im = Image.new("RGB", (s, s), (10, 25, 41))
    d = ImageDraw.Draw(im)
    # sky-to-sea gradient
    for y in range(s):
        f = y / s
        d.line([(0, y), (s, y)], fill=(int(14 + 20 * f), int(54 + 50 * f), int(92 + 60 * f)))
    # sand
    d.polygon([(0, s * 0.80), (s * 0.35, s * 0.74), (s, s * 0.78), (s, s), (0, s)], fill=(227, 207, 156))
    # the wave: a curling crest
    pts = []
    for i in range(0, 101):
        x = s * (0.10 + 0.80 * i / 100)
        y = s * (0.70 - 0.32 * math.exp(-((i - 62) / 22) ** 2))
        pts.append((x, y))
    body = pts + [(s * 0.90, s * 0.78), (s * 0.10, s * 0.78)]
    d.polygon(body, fill=(31, 120, 200))
    # the lip curling over
    cx, cy, r = s * 0.66, s * 0.47, s * 0.15
    d.pieslice([cx - r, cy - r, cx + r, cy + r], 180, 360, fill=(31, 120, 200))
    d.ellipse([cx - r * 0.55, cy - r * 0.35, cx + r * 0.55, cy + r * 0.75], fill=(14, 60, 110))
    # white water
    d.line(pts[20:75], fill=(240, 248, 255), width=int(s * 0.03))
    d.arc([cx - r, cy - r, cx + r, cy + r], 180, 330, fill=(240, 248, 255), width=int(s * 0.03))
    for i in range(7):
        x = s * (0.18 + 0.09 * i)
        d.ellipse([x, s * 0.70, x + s * 0.06, s * 0.76], fill=(240, 248, 255))
    return im.resize((size, size), Image.LANCZOS)


os.makedirs(OUT, exist_ok=True)
for n in (192, 512):
    icon(n).save(os.path.join(OUT, f"icon-{n}.png"), optimize=True)
    print("wrote", os.path.join(OUT, f"icon-{n}.png"))
