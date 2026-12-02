#!/usr/bin/env python3
"""
Build the phone app's user's manual:

    python tools/shoot.py        (first, to refresh the screenshots; serve the folder on 8480)
    python tools/make_guide.py

Writes "Sea-Swell-Surf Users Manual.docx" in the project folder, then uses LibreOffice
(if installed) to make the .doc and .pdf copies. Needs python-docx and Pillow. The helpers
are those of the Windows app's manual builder (../Sea-Swell-Surf/tools/make_guide.py).
"""
import os
import subprocess
from datetime import date

from docx import Document
from docx.enum.table import WD_TABLE_ALIGNMENT
from docx.enum.text import WD_ALIGN_PARAGRAPH, WD_BREAK
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.shared import Inches, Pt, RGBColor
from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.normpath(os.path.join(HERE, ".."))
SCREENS = os.path.join(HERE, "screens")
OUT = os.path.join(ROOT, "Sea-Swell-Surf Users Manual.docx")
SOFFICE = r"C:\Program Files\LibreOffice\program\soffice.exe"

NAVY = RGBColor(0x0A, 0x2A, 0x4A)
TEAL = RGBColor(0x0E, 0x7C, 0x72)
GREY = RGBColor(0x55, 0x5F, 0x6B)
FONT = "Arial"

doc = Document()

# ── page and styles ──────────────────────────────────────────────────────────
sec = doc.sections[0]
sec.page_width, sec.page_height = Inches(8.5), Inches(11)
sec.left_margin = sec.right_margin = Inches(1)
sec.top_margin = sec.bottom_margin = Inches(0.9)


def style(name, size, bold=False, color=None, before=0, after=6, keep=False):
    s = doc.styles[name]
    s.font.name = FONT
    s.element.rPr.rFonts.set(qn("w:eastAsia"), FONT)
    s.font.size = Pt(size)
    s.font.bold = bold
    s.font.italic = False
    if color is not None:
        s.font.color.rgb = color
    pf = s.paragraph_format
    pf.space_before, pf.space_after = Pt(before), Pt(after)
    pf.keep_with_next = keep
    return s


style("Normal", 11, after=6).paragraph_format.line_spacing = 1.12
style("Title", 28, bold=True, color=NAVY, after=4)
style("Subtitle", 14, color=TEAL, after=18)
style("Heading 1", 18, bold=True, color=NAVY, before=18, after=8, keep=True)
style("Heading 2", 14, bold=True, color=TEAL, before=14, after=6, keep=True)
style("Heading 3", 12, bold=True, color=NAVY, before=10, after=4, keep=True)
style("List Bullet", 11, after=3)
style("Caption", 9, color=GREY, after=10)


def para(text="", bold_lead=None, style_name=None, align=None, after=None, italic=False, color=None):
    p = doc.add_paragraph(style=style_name)
    if bold_lead:
        p.add_run(bold_lead).bold = True
    r = p.add_run(text)
    r.italic = italic
    if color is not None:
        r.font.color.rgb = color
    if align is not None:
        p.alignment = align
    if after is not None:
        p.paragraph_format.space_after = Pt(after)
    return p


def h1(text):
    return doc.add_heading(text, level=1)


def h2(text):
    return doc.add_heading(text, level=2)


def bullets(items):
    for item in items:
        p = doc.add_paragraph(style="List Bullet")
        if isinstance(item, tuple):
            p.add_run(item[0]).bold = True
            p.add_run(item[1])
        else:
            p.add_run(item)


def steps(items):
    """Numbered steps, typed out so every list starts again at 1."""
    for i, item in enumerate(items, 1):
        p = doc.add_paragraph()
        pf = p.paragraph_format
        pf.left_indent, pf.first_line_indent = Inches(0.35), Inches(-0.3)
        pf.space_after = Pt(4)
        pf.tab_stops.add_tab_stop(Inches(0.35))
        p.add_run(f"{i}.").bold = True
        p.add_run("\t")
        if isinstance(item, tuple):
            p.add_run(item[0]).bold = True
            p.add_run(item[1])
        else:
            p.add_run(item)


def shade(cell, hex_fill):
    tc_pr = cell._tc.get_or_add_tcPr()
    shd = OxmlElement("w:shd")
    shd.set(qn("w:val"), "clear")
    shd.set(qn("w:color"), "auto")
    shd.set(qn("w:fill"), hex_fill)
    tc_pr.append(shd)


def cell_margins(table, top=70, bottom=70, left=110, right=110):
    mar = OxmlElement("w:tblCellMar")
    for side, val in (("top", top), ("left", left), ("bottom", bottom), ("right", right)):
        el = OxmlElement(f"w:{side}")
        el.set(qn("w:w"), str(val))
        el.set(qn("w:type"), "dxa")
        mar.append(el)
    table._tbl.tblPr.append(mar)


def no_split(row):
    cant = OxmlElement("w:cantSplit")
    cant.set(qn("w:val"), "true")
    row._tr.get_or_add_trPr().append(cant)


def note(text, lead="Note: ", fill="FFF4D6"):
    """A shaded one-cell box for warnings and tips."""
    t = doc.add_table(rows=1, cols=1)
    t.alignment = WD_TABLE_ALIGNMENT.CENTER
    t.style = "Table Grid"
    cell_margins(t, 90, 90, 140, 140)
    c = t.rows[0].cells[0]
    c.width = Inches(6.5)
    fix_widths(t, [6.5])
    shade(c, fill)
    p = c.paragraphs[0]
    p.paragraph_format.space_after = Pt(0)
    p.add_run(lead).bold = True
    p.add_run(text)
    doc.add_paragraph().paragraph_format.space_after = Pt(2)


def warning(text, lead="Warning: "):
    note(text, lead, fill="F8D7D3")


def fix_widths(t, widths):
    """Column widths that LibreOffice honours too: the table grid, a fixed layout and the
    total table width, not only each cell's width."""
    for i, w in enumerate(widths):
        t.columns[i].width = Inches(w)
    grid = t._tbl.tblGrid
    for i, gc in enumerate(grid.findall(qn("w:gridCol"))):
        gc.set(qn("w:w"), str(int(widths[i] * 1440)))
    pr = t._tbl.tblPr
    lay = OxmlElement("w:tblLayout")
    lay.set(qn("w:type"), "fixed")
    pr.append(lay)
    tw = pr.find(qn("w:tblW"))
    if tw is None:
        tw = OxmlElement("w:tblW")
        pr.append(tw)
    tw.set(qn("w:w"), str(int(sum(widths) * 1440)))
    tw.set(qn("w:type"), "dxa")


def table(headers, rows, widths, fills=None):
    t = doc.add_table(rows=1, cols=len(headers))
    t.style = "Table Grid"
    t.alignment = WD_TABLE_ALIGNMENT.CENTER
    t.autofit = False
    cell_margins(t)
    for i, text in enumerate(headers):
        c = t.rows[0].cells[i]
        c.width = Inches(widths[i])
        shade(c, "0A2A4A")
        p = c.paragraphs[0]
        p.paragraph_format.space_after = Pt(0)
        r = p.add_run(text)
        r.bold = True
        r.font.color.rgb = RGBColor(0xFF, 0xFF, 0xFF)
    for n, row in enumerate(rows):
        new_row = t.add_row()
        no_split(new_row)
        cells = new_row.cells
        for i, text in enumerate(row):
            cells[i].width = Inches(widths[i])
            if fills and fills[n] and i == 0:
                shade(cells[i], fills[n])
            elif n % 2:
                shade(cells[i], "F1F5F9")
            p = cells[i].paragraphs[0]
            p.paragraph_format.space_after = Pt(0)
            r = p.add_run(text)
            if i == 0:
                r.bold = True
    hdr = OxmlElement("w:tblHeader")
    hdr.set(qn("w:val"), "true")
    t.rows[0]._tr.get_or_add_trPr().append(hdr)
    fix_widths(t, widths)
    doc.add_paragraph().paragraph_format.space_after = Pt(2)
    return t


def figure(name, caption, width=6.5, crop=None):
    """One screenshot, full width, caption underneath; crop = (left, top, right, bottom) px."""
    src = os.path.join(SCREENS, name + ".jpg")
    if crop:
        img = Image.open(src).crop(crop)
        src = os.path.join(SCREENS, f"_crop_{name}.jpg")
        img.save(src, quality=92)
    t = doc.add_table(rows=2, cols=1)
    t.alignment = WD_TABLE_ALIGNMENT.CENTER
    p = t.rows[0].cells[0].paragraphs[0]
    p.alignment = WD_ALIGN_PARAGRAPH.CENTER
    p.paragraph_format.space_after = Pt(2)
    p.paragraph_format.keep_with_next = True
    p.add_run().add_picture(src, width=Inches(width))
    cp = t.rows[1].cells[0].paragraphs[0]
    cp.style = doc.styles["Caption"]
    cp.alignment = WD_ALIGN_PARAGRAPH.CENTER
    cp.add_run(caption)
    for row in t.rows:
        no_split(row)


def page_break():
    doc.add_paragraph().add_run().add_break(WD_BREAK.PAGE)


def add_field(paragraph, instr):
    run = paragraph.add_run()
    for kind, text in (("begin", None), (None, instr), ("end", None)):
        if kind:
            el = OxmlElement("w:fldChar")
            el.set(qn("w:fldCharType"), kind)
        else:
            el = OxmlElement("w:instrText")
            el.set(qn("xml:space"), "preserve")
            el.text = text
        run._r.append(el)
    return run


# footer: title on the left, page number on the right
fp = sec.footer.paragraphs[0]
fp.paragraph_format.tab_stops.add_tab_stop(Inches(6.5), alignment=2)
r = fp.add_run("Sea-Swell-Surf for phones \u2013 User\u2019s Manual\tPage ")
r.font.size = Pt(9)
r.font.color.rgb = GREY
add_field(fp, "PAGE").font.size = Pt(9)



def phones(items, width=None):
    """Two or three phone screenshots side by side, each with its caption: [(name, caption), ...]."""
    items = list(items)
    width = width or (2.55 if len(items) <= 2 else 1.95)
    t = doc.add_table(rows=2, cols=len(items))
    t.alignment = WD_TABLE_ALIGNMENT.CENTER
    for i, (name, caption) in enumerate(items):
        p = t.rows[0].cells[i].paragraphs[0]
        p.alignment = WD_ALIGN_PARAGRAPH.CENTER
        p.paragraph_format.space_after = Pt(2)
        p.paragraph_format.keep_with_next = True
        p.add_run().add_picture(os.path.join(SCREENS, name + ".jpg"), width=Inches(width))
        cp = t.rows[1].cells[i].paragraphs[0]
        cp.style = doc.styles["Caption"]
        cp.alignment = WD_ALIGN_PARAGRAPH.CENTER
        cp.add_run(caption)
    for row in t.rows:
        no_split(row)
    fix_widths(t, [6.5 / len(items)] * len(items))
    doc.add_paragraph().paragraph_format.space_after = Pt(2)


def phone(name, caption, width=2.7):
    figure(name, caption, width=width)


URL = "https://jlblan2.github.io/sea-swell-surf/"

# ── title page ───────────────────────────────────────────────────────────────
for _ in range(2):
    doc.add_paragraph()
doc.add_paragraph("Sea-Swell-Surf", style="Title")
doc.add_paragraph("User’s Manual for iPhone and Android", style="Subtitle")
para(f"Version 1.0. Manual dated {date.today().strftime('%B %d, %Y').replace(' 0', ' ')}", color=GREY)
para("Web address: " + URL)
para("")
para("Sea-Swell-Surf forecasts the sea, the swell and the surf on a beach, hour by hour for the "
     "next 7 days. It is for boat crews who have to go out through the surf or come in through "
     "it, and for surfers. For every hour it tells you:")
bullets([
    "how many lines of breakers there are, and how far off the beach each one is",
    "how big the breakers and the bigger set waves are",
    "what kind of breaker to expect: spilling, plunging, or collapsing/surging",
    "how wide the surf zone is and how long a boat will be in it",
    "which way the longshore current is setting, and how fast",
    "a GO, CAUTION or NO-GO call against your boat and your limits, with advice for departing "
    "and approaching, or a surf rating for your level with a surf report",
])
para("It works for any beach. On United States coasts it uses NOAA surveys detailed enough to "
     "show the individual sandbars. Elsewhere the seabed data is much coarser, and the app says so.")
para("This is the phone version of the Sea-Swell-Surf Windows program. It works out the surf the "
     "same way and gives the same answers.")
para("")
warning("Sea-Swell-Surf is a planning aid. It does not replace your own look at the surf, your "
        "organization's operating rules, or your judgment. Sandbars move, forecasts are wrong at "
        "times, and the app cannot see what is happening on the beach right now. Always watch "
        "several sets yourself before committing to the surf.")

page_break()

# ── contents ─────────────────────────────────────────────────────────────────
h1("Contents")
for line in [
    "1.  Installing the app on your phone",
    "2.  The screen at a glance",
    "3.  Choosing a beach",
    "4.  Picking the hour",
    "5.  The map",
    "6.  Map colors",
    "7.  The hourly table",
    "8.  The surf profile and the tide",
    "9.  Boat guidance",
    "10. Surfing",
    "11. Estuaries: crossing an inlet\u2019s bar",
    "12. Settings",
    "13. Using it offshore with no signal",
    "14. Reading the surf: terms used in the app",
    "15. Where the data comes from, and limits",
    "16. Troubleshooting",
]:
    para(line, after=2)

page_break()

# ── 1 ────────────────────────────────────────────────────────────────────────
h1("1.  Installing the app on your phone")
para("Sea-Swell-Surf is a web app. It does not come from the App Store or Google Play. You open "
     "its web page once, add it to your Home Screen, and from then on it opens like any other "
     "app. Do this where you have a good internet connection.")
h2("iPhone (or iPad)")
steps([
    ("Open Safari ", "and go to " + URL),
    ("Tap the Share button ", "(the square with an arrow pointing up). On an iPhone it is at the "
     "bottom of the screen; on an iPad, at the top."),
    ("Tap “Add to Home Screen”. ", "If you do not see it, scroll to the bottom of the list, "
     "tap “Edit Actions…” and add it."),
    ("Tap “Add” ", "(top right), close Safari, and open Sea-Swell-Surf from its new icon."),
])
h2("Android phone")
steps([
    ("Open Chrome ", "and go to " + URL),
    ("Tap the menu ", "(three dots, top right)."),
    ("Tap “Install app” or “Add to Home screen”, ", "then “Install”."),
    ("Open Sea-Swell-Surf ", "from its icon on the Home screen or in the app drawer."),
])
para("Samsung Internet: tap the menu (three lines, bottom right), then “Add page to”, "
     "then “Home screen”.")
h2("The first time you open it")
phones([("disclaimer", "The disclaimer, shown once."),
        ("first", "Ready to pick a beach.")])
bullets([
    ("Read the disclaimer and tap ", "“I understand and accept”. It is asked only once."),
    ("Then pick a beach ", "(section 3). The app remembers it and opens it again next time."),
    ("Always open the app from its icon. ", "On an iPhone the icon and Safari keep separate "
     "settings and downloads."),
])
h2("Updates and removing it")
bullets([
    ("Updates ", "come by themselves: when you open the app with an internet connection it picks "
     "up any new version. Close it and open it again to start using the new version."),
    ("To remove it: ", "iPhone, press and hold the icon, then Remove App, Delete App. Android, "
     "press and hold the icon, then Uninstall."),
])

page_break()

# ── 2 ────────────────────────────────────────────────────────────────────────
h1("2.  The screen at a glance")
phone("map", "New Smyrna Beach, Florida, forecast for one hour.", width=3.0)
table(["Part", "What it is for"], [
    ["Search box (top)", "Type a beach, town or position and tap Find. The circle button moves "
                         "the map to where you are."],
    ["Hour bar", "The hour you are looking at, colored by its status. The arrows step one hour; "
                 "the slider moves through the week (section 4)."],
    ["Main area", "The tab you have open: Map, Hours, Profile, Guidance (or Surf report) or "
                  "Settings. In Estuary mode Profile and Guidance become Channel and Bar."],
    ["Bar under the map", "Colour picks what the map is coloured by (section 6). Seabed shows "
                          "the seabed from offshore to the beach under the map (section 8). "
                          "Beach info shows where the beach is and which survey it uses."],
    ["Status line", "What the app is doing, and messages such as OFFLINE."],
    ["Tab bar (bottom)", "Switches between the five tabs."],
], [1.6, 4.9])

# ── 3 ────────────────────────────────────────────────────────────────────────
h1("3.  Choosing a beach")
steps([
    ("Search: ", "type a beach or town and tap Find. If more than one place matches, a list drops "
     "down; tap the right one. The map moves there. You can also type a position, for example "
     "29.03, -80.893 or 29.03N 80.893W; that forecasts the beach straight away."),
    ("Or tap the circle button ", "to move the map to where you are (allow Location if asked)."),
    ("Zoom in and tap right on the water’s edge. ", "The forecast starts at once."),
])
phones([("search", "Several places match the search."),
        ("beachinfo", "Beach information, under the map.")])
para("Moving the map: drag with one finger; pinch, or the + and – buttons, to zoom.")
para("The first forecast for a beach takes 10 to 40 seconds, because the app downloads the seabed "
     "survey around it. The status line says what it is doing. After that, the same beach opens in "
     "a few seconds.")
h2("What the app does with your tap")
bullets([
    ("It finds the water’s edge ", "nearest the point you tapped, from the seabed and land "
     "elevation survey."),
    ("It works out which way the beach faces: ", "the direction straight out to sea (the "
     "offshore bearing)."),
    ("It draws five profiles out to sea: ", "one at your point (yellow) and one each at 200 m and "
     "400 m either side (blue). Comparing them shows where the bar is lower or has a gap."),
    ("It downloads the forecast ", "from the wave model’s point nearest the beach, and the "
     "wind at the beach, and works out the surf for all 168 hours."),
])
h2("Check the beach information")
para("Tap Beach info under the map every time you pick a new beach:")
bullets([
    ("“facing ENE (65° true out to sea)”: ", "check this against the chart. If it is "
     "wrong (inlets, piers, bays), set the offshore bearing in Settings and forecast again."),
    ("The seabed survey and its year: ", "sandbars move with every storm, so an old survey may not "
     "show today’s bars."),
    ("Where the offshore forecast comes from: ", "how far out the wave model’s point is, and "
     "how deep."),
    ("A coarse-data warning ", "(in red) where only the 450 m world data exists. There the break "
     "lines and breaker types are only a rough guide."),
])

page_break()

# ── 4 ────────────────────────────────────────────────────────────────────────
h1("4.  Picking the hour")
para("The hour bar under the search box sets the hour for every tab: the map, the profile and "
     "the guidance all show that hour.")
bullets([
    ("◀ and ▶ ", "step back and forward one hour."),
    ("The slider ", "moves through all 7 days."),
    ("Tap a row ", "in the Hours tab to jump to that hour, or tap the tide curve on the Profile "
     "tab (section 8)."),
])
para("The bar is colored like the table: green for GO or NO SURF, yellow for CAUTION and red for "
     "NO-GO (or the surf rating colors when Surfing is selected). When a beach opens, the app "
     "starts at the current hour at the beach. Times are always local time at the beach, which "
     "may differ from the time on your phone.")

# ── 5 ────────────────────────────────────────────────────────────────────────
h1("5.  The map")
para("For the hour picked, the map shows:")
table(["Drawn as", "Meaning"], [
    ["Red dot", "The water’s edge the app found."],
    ["Yellow line", "Your profile, out to sea."],
    ["Thin blue lines", "The profiles 200 m and 400 m either side."],
    ["White wind barb", "Drawn out to sea. The staff points to where the wind comes FROM. The "
                        "feathers give the speed: a half feather is 5 kn, a full feather 10 kn, a "
                        "flag 50 kn. A circle means calm."],
    ["Blue and green arrows", "The biggest swell (blue) and the next (green), pointing the way "
                              "they travel. The bars across the tail stand for wave crests; the "
                              "longer the arrow, the bigger the swell."],
    ["Magenta arrow", "The longshore current in the surf zone, pointing the way the water moves "
                      "along the beach. Longer is faster. A small ring means slack."],
    ["Box, top left", "The time, the wind with gusts, the current, each swell and the water "
                      "temperature, in words."],
], [1.6, 4.9])
note("The current arrow is the current driven by breaking waves only. Tidal currents in inlets "
     "and along the coast are not included.")

page_break()

# ── 6 ────────────────────────────────────────────────────────────────────────
h1("6.  Map colors")
para("The Colour menu under the map colors the map by one thing at a time, for the hour picked. "
     "The colors are half see-through so the picture shows under them, and a legend in the bottom "
     "left corner gives the scale. Zoom out to see the colors over a wider area.")
table(["Colour", "What it shows"], [
    ["Wave heights", "The app’s own model of the waves coming in over the seabed, between "
                     "the five profiles. Waves grow just before a bar and drop where they break."],
    ["Sea height", "The seas out at sea, swell and wind waves together, in the wave model’s "
                   "cells (about 9 km), with arrows the way they travel."],
    ["Swell height", "The main swell out at sea, in the wave model’s cells (about 9 km), with "
                     "arrows the way it travels."],
    ["Wind wave height", "The short, steep waves raised by the local wind, out at sea."],
    ["Wave period", "The average time between waves. Red and orange are short chop; green and "
                    "blue are long-period groundswell."],
    ["Wind speed", "The wind at 81 points about 4.5 km apart, blended, with arrows the way it "
                   "blows."],
    ["Visibility", "Red is fog (under half a mile), blue is 10 miles or more."],
    ["Precipitation", "Rain in that hour; dry areas are left clear."],
    ["Cloud cover", "White to dark grey; clear sky is left clear."],
    ["Air temperature", "10°F bands, 2 m above the ground or sea."],
    ["Current speed", "Ocean currents in 9 km cells offshore with arrows, and the longshore "
                      "current between the profiles."],
    ["Water temperature", "Sea surface temperature in 9 km cells, labeled."],
    ["Tide height", "Sea level above or below mean sea level: browns below, blues above."],
    ["None", "No colors."],
], [1.6, 4.9])
phones([("layer-swell", "Swell height offshore, with its direction."),
        ("layer-windwave", "Wind wave height."),
        ("layer-period", "Wave period.")])
phones([("layer-wind", "Wind speed: lighter over land."),
        ("layer-vis", "Visibility: early-morning fog."),
        ("layer-rain", "Rain moving over the coast.")])
phones([("layer-cloud", "Cloud cover."),
        ("layer-air", "Air temperature."),
        ("layer-current", "Ocean currents offshore.")])
phones([("layer-sst", "Water temperature."),
        ("layer-tide", "Tide height.")])
para("The colors that cover the area around the beach (everything except Wave heights) are "
     "downloaded in the background after the forecast is ready. While they download, the map says "
     "so. The ocean models have no values within a few km of the coast, so there is usually a gap "
     "next to the beach.")

page_break()

# ── 7 ────────────────────────────────────────────────────────────────────────
h1("7.  The hourly table")
phone("hours", "The Hours tab. Scroll down for later hours and sideways for more columns.")
para("One row per hour for 7 days. Tap a row to pick that hour. The Time column stays in place "
     "while you scroll sideways.")
table(["Column", "Meaning"], [
    ["Time", "Local time at the beach."],
    ["Status", "NO-GO, CAUTION, GO or NO SURF, against your Settings (section 12). With Surfing "
               "selected this column is called Surf and gives the surf rating (section 10)."],
    ["Seas", "Significant wave height of the whole sea offshore (swell and wind waves together) "
             "and its period: the average of the highest third of the waves, about what an "
             "experienced eye reports."],
    ["Main swell", "The biggest wave train offshore: height, period and where it comes from."],
    ["Breakers", "Significant height of the breakers at the worst break line."],
    ["Set waves", "The bigger waves of a set breaking there (the average of the highest 1 in 10). "
                  "Plan on these."],
    ["Type", "Spilling, plunging or surging (collapsing/surging) (section 14)."],
    ["Lines", "Number of separate lines of breakers."],
    ["Surf zone", "Distance from the water’s edge to the outermost break line."],
    ["Longshore", "The strongest longshore current and the way it sets. A dash: under 0.1 kn."],
    ["Wind kn", "Speed, gusts and where it blows from; “on” onshore, “off” "
                "offshore, “cro” cross-shore."],
    ["Tide ft", "Sea level above or below mean sea level, and rise, fall or slack."],
    ["Water", "Water temperature in °F and °C."],
    ["Rip risk", "Low, Moderate or High: how likely rip currents are (section 14)."],
], [1.3, 5.2])

# ── 8 ────────────────────────────────────────────────────────────────────────
h1("8.  The surf profile and the tide")
phone("profile", "The Profile tab: the beach in cross-section, and the tide curve.")
para("A cross-section of the beach for the hour picked, looking along the beach: the open sea is "
     "on the left and the beach on the right.")
table(["Drawn as", "Meaning"], [
    ["Tan area", "The seabed and beach from the survey."],
    ["Light blue", "The water at that hour’s sea level."],
    ["Dark blue lines", "The wave height band: half the significant height above (solid) and "
                        "below (dashed) the surface. Where it narrows, waves are breaking."],
    ["Pink bands", "Break lines, labeled with the breaker height and type."],
    ["Red dashed line", "Where the bigger set waves start to break. Wait outside it."],
    ["Purple line", "The longshore current across the surf zone."],
    ["Tide curve", "Sea level over the 24 hours around the hour picked; red line = that hour. "
                   "Highs and lows are marked with time and height. It is coloured by height like the "
                   "map's Tide height layer: browns below mean sea level, yellow near it, blues "
                   "above. Tap the curve to pick an hour."],
], [1.6, 4.9])
para("Above the drawing, the first menu picks which of the five profiles to draw (for example "
     "“200 m to the NNW”), to compare the bar along the beach. The second sets how far out "
     "to draw: “auto” fits the surf zone.")
note("The tide times are from the forecast for the open sea offshore. Inside inlets and bays the "
     "tide is later; use the official tide tables for exact times.")
h2("The seabed under the map")
phone("seabed", "Seabed on: the cross-section under the map for the same hour.")
para("Tap Seabed under the map to see the seabed from offshore to the beach without leaving the "
     "map. It is the same cross-section as the Profile tab, for the same hour and the same "
     "profile (the yellow line on the map unless you picked another on the Profile tab), with the "
     "breaking waves, the sets line and the longshore current. Use the hour bar and it follows. "
     "Tap Seabed again to hide it and give the map the whole screen. The app remembers whether it "
     "was on.")

page_break()

# ── 9 ────────────────────────────────────────────────────────────────────────
h1("9.  Boat guidance")
phones([("guidance", "Guidance: the status and why."),
        ("guidance-2", "Further down: approaching, tide and water.")])
para("With Boating selected, the Guidance tab explains the status for the hour picked:")
bullets([
    ("SEAS OFFSHORE ", "at the top: the seas as a marine forecast gives them, with the bigger "
     "waves, the period, where they come from, and whether they build or ease over the next 6 "
     "hours. It heads the Surf report and the Bar tab too."),
    ("The reasons ", "for the status, for example set waves above your limit."),
    ("Made up of: ", "each wave train offshore, and any heading away from the beach."),
    ("Wind and rip current risk, ", "with the reasons for the risk."),
    ("Each break line: ", "where it starts and ends, the depth, breaker height and type."),
    ("Surf zone and transit: ", "how wide it is and how long you will be in it at your speed."),
    ("Calmest lane, ", "when another profile has clearly smaller set waves."),
    ("Longshore current ", "and which way it sets, and how often sets come."),
    ("Departing and approaching: ", "technique for those conditions, with the number of waves "
     "you will meet going out and the speed of the waves to match coming in."),
    ("Tide and water temperature, ", "with a cold-water warning below 60°F."),
])
h2("How the status is decided")
table(["Status", "When"], [
    ["NO-GO", "Set waves above your limit; or a third of the boat’s length or more; or "
              "plunging breakers a quarter of its length or more."],
    ["CAUTION", "Set waves above 60 % of your limit, or a fifth of the boat’s length; plunging "
                "breakers of 2 ft or more; a longshore current of 1.5 kn or more; or onshore wind "
                "of 20 kn or more."],
    ["GO", "Breakers present but within all of those limits."],
    ["NO SURF", "No break lines between the open sea and the beach."],
], [1.2, 5.3], fills=["F8D0CC", "FFF1C2", "D9F2E3", "D9F2E3"])
para("These thresholds are guides for planning, not rules. Follow your organization’s "
     "operating limits.", color=GREY)
h2("Departing and approaching, in brief")
bullets([
    ("Departing: ", "wait inside the break and watch the sets. Go as the last wave of a set breaks, "
     "and take every wave bow-on, square to the crest."),
    ("Approaching: ", "stop outside the outermost break and count the sets. Follow the last wave of "
     "a set in on its back at about the wave speed given. Keep the stern square to the seas."),
    ("Plunging breakers: ", "never be under a curling lip."),
    ("Steep beaches: ", "the backwash pulls hard; beach the boat quickly."),
])
note("This does not replace training. Surf operations need practice under qualified "
     "supervision, and many organizations do not allow their boats in surf at all.",
     lead="Remember: ")

page_break()

# ── 10 ───────────────────────────────────────────────────────────────────────
h1("10.  Surfing")
para("In Settings choose Use the forecast for: Surfing, and your ability. The Status column and "
     "the hour bar then show a surf rating, and the Guidance tab becomes the Surf report.")
phones([("surf-hours", "Surf ratings in the table."),
        ("surf-report", "The Surf report.")])
table(["Rating", "Meaning"], [
    ["VERY GOOD", "Good size for your ability, a long-period swell and clean wind."],
    ["GOOD", "Most things are right; one is not ideal."],
    ["FAIR", "Surfable, but small, weak, choppy or the wrong type of wave for you."],
    ["POOR", "Several things against it: short-period wind swell, onshore wind, dumping shorebreak."],
    ["FLAT", "Breakers under about a foot."],
    ["TOO BIG", "Set waves bigger than a surfer at your level should paddle out in: about 4 ft "
                "(beginner), 8 ft (intermediate), 30 ft (advanced)."],
], [1.3, 5.2], fills=["A9E0BD", "D9F2E3", "FFF1C2", "F1E4D4", "ECECEC", "F8D0CC"])
para("The rating scores the wave size against your ability, the swell period (longer is "
     "better), the wind (light or offshore is clean, onshore is choppy) and the type of breaker. "
     "These weights are the developer’s judgment and have not been checked against surf "
     "reports; use the rating to find likely windows, then go and look.")
para("The Surf report gives the reasons, each break, the sets, a smaller-wave channel if there is "
     "one, which way you will drift, the rip current risk and what to do in a rip, the tide, the "
     "water temperature with a wetsuit suggestion, and the best daylight surf in the next 3 days "
     "(counting only hours when the sun is up at the beach).")
table(["Water temperature", "Usual wetsuit"], [
    ["75°F and warmer", "Boardshorts or a swimsuit."],
    ["70-74°F", "Boardshorts with a neoprene top, or a shorty."],
    ["65-69°F", "A 2 mm spring suit or a 3/2 mm full suit."],
    ["60-64°F", "A 3/2 mm full suit."],
    ["55-59°F", "A 4/3 mm full suit."],
    ["50-54°F", "A 5/4 mm full suit with booties, gloves and a hood."],
    ["Under 50°F", "A 5/4 or 6/5 mm hooded suit, booties and gloves."],
], [2.0, 4.5])
warning("Check the beach flags and the National Weather Service surf zone forecast, surf with a "
        "friend, and watch the sets before paddling out.")

page_break()

# ── 11 ───────────────────────────────────────────────────────────────────────
h1("11.  Estuaries: crossing an inlet\u2019s bar")
para("Inlets, river mouths and harbor entrances are where many small boats get into trouble. The "
     "tide runs in and out through a narrow gap, and the ebb running out meets the swell coming in "
     "on the shallow bar outside: it shortens the waves, so they get higher and steeper, and on a "
     "strong ebb they break right across the channel. Estuary mode forecasts this, hour by hour, "
     "for boats entering from sea and boats leaving from inland.")
steps([
    ("In Settings choose Location type: Estuary, ", "and set your boat\u2019s draft, the inlet\u2019s "
     "typical strongest current and the slack delay if you know them (below)."),
    ("Tap in the channel where your trip starts or ends: ", "your marina, a dock, or the inlet "
     "itself. The forecast covers the channel from the outer marker in to that point."),
    ("The app finds the channel\u2019s outer marker ", "(the sea buoy) on NOAA\u2019s electronic "
     "charts: a safe water buoy if the channel has one, otherwise its channel buoy furthest out in "
     "open water. It follows the channel through the water from your point out to the marker, "
     "round its bends, and reads the seabed along the way: the throat (the narrowest part of the "
     "inlet\u2019s mouth), the bar (the shallowest water seaward of the throat) and the shallowest "
     "water inside."),
    ("Where the charts show no channel buoys ", "(or there is no connection to the charts), the "
     "channel is taken as a straight line through your point, from 1 km or more past the bar. "
     "Tap the inlet at its narrowest point between the banks or jetties for this."),
])
phones([("est-map", "Ponce de Leon Inlet from a point by Inlet Harbor: the channel out to the "
                    "outer marker (green), the throat (red) and the bar (orange)."),
        ("est-hours", "The hourly table: Entering and Leaving.")])
table(["Column", "What it shows"], [
    ["Entering / Leaving", "GO, CAUTION or NO-GO for a boat coming in from sea and for one going "
                           "out from inland."],
    ["Bar waves", "Wave height over the bar with the current; \u201cbreaking\u201d when the ebb "
                  "stops the waves before they reach it."],
    ["Breakers, Set waves", "Where waves break on the crossing: their height and the bigger sets."],
    ["Steeper", "How much steeper the seas are at their steepest than at slack water: positive on "
                "the ebb, negative on the flood; \u201cblocked\u201d when the ebb stops the waves."],
    ["Current", "The tidal current over the bar, flood (running in) or ebb (running out)."],
    ["Bar depth", "Water over the bar now, with the tide."],
], [1.7, 4.8])
phones([("est-channel", "The Channel tab: the seabed from the outer marker (left) to your "
                        "point (right), the waves, and the current in purple."),
        ("est-bar", "The Bar tab: guidance for this hour.")])
bullets([
    ("The Channel tab ", "shows distances along the channel from the throat. Light red marked "
     "\u201csome waves breaking\u201d is where a few waves break now and then on the current; "
     "\u201cwaves blocked by the ebb\u201d marks a tide rip. The tide chart also shows the "
     "current in the throat: flood above the dotted line, ebb below."),
    ("The Bar tab ", "names the outer marker, then gives the throat and bar, the water over the "
     "bar and inside, the current and the next slack waters, the waves compared with slack water, "
     "the steepest seas and any breakers, the water under your keel, wind chop inside, and for "
     "each direction the status, your speed over the ground, how to cross and the best times in "
     "the next 3 days (the gentlest of them, on the flood and slack, when most hours are GO)."),
])
h2("How the status is decided at an inlet")
table(["Status", "When"], [
    ["NO-GO", "Breaking set waves above your limit, a third of the boat\u2019s length or more, or "
              "plunging breakers a quarter of its length; less than 1 ft under the keel over the "
              "bar (or at the shallowest spot inside) in the trough of a set wave; or a current "
              "about as fast as your boat."],
    ["CAUTION", "Breaking set waves near your limit or a fifth of the boat\u2019s length; some "
                "waves breaking on the current; the ebb stopping the waves (a tide rip); seas a "
                "quarter steeper than at slack; less than 2 ft under the keel; wind of 15 kn or "
                "more against the ebb; following breakers on a strong flood; wind chop inside."],
    ["GO", "None of these."],
], [1.1, 5.4], fills=["F8D0CC", "FFF1C2", "D9F2E3"])
h2("The tidal current")
para("The app has no current meter in the inlet. It estimates the current from the forecast tide "
     "outside: the bay fills on the rising tide and empties on the falling tide, a little late. "
     "Two settings tune it: the typical strongest current in the inlet (NOAA Tidal Current "
     "Predictions give it for most US inlets; about 2 kn is usual for natural inlets) and how long "
     "after high and low water the current turns (60 minutes suits many inlets). River flow, storm "
     "surge and wind set-up are not included.")
phone("est-settings", "Settings in Estuary mode.", width=2.5)
warning("The current is an estimate and the thresholds are the developer\u2019s judgment. Check "
        "NOAA tidal current predictions, bar observations and any rough bar advisory, and look at "
        "the bar yourself before crossing.")

page_break()

# ── 12 ───────────────────────────────────────────────────────────────────────
h1("12.  Settings")
phones([("settings", "Settings: boating."),
        ("surf-settings", "Settings: surfing.")])
table(["Setting", "What to enter"], [
    ["Location type", "Beach (sections 3 to 10) or Estuary: an inlet, river mouth or harbor "
                      "bar (section 11)."],
    ["Use the forecast for", "Boating or Surfing (Beach only)."],
    ["Boat length (ft)", "Length overall. Breakers are dangerous in proportion to it."],
    ["Speed you hold through the surf (kn)", "The speed you can keep in the surf zone. It sets "
                                             "the transit time and how many waves you meet."],
    ["Largest breaker you accept (ft)", "Your limit, or your organization’s."],
    ["Surfing ability", "Beginner, Intermediate or Advanced (Surfing only)."],
    ["Units", "Feet, knots and yards, or metres and metres per second."],
    ["Offshore bearing", "Leave blank for automatic. Near inlets, piers and bays type the "
                         "direction straight out to sea in degrees true, then tap Forecast this "
                         "beach again. In Estuary mode: the direction down the channel out to "
                         "sea; only chart buoys out that way are used."],
    ["Boat draft, strongest current, slack delay", "Estuary only (section 11)."],
], [2.3, 4.2])
para("Changes take effect at once; nothing is downloaded again. Further down, About has the data "
     "credits, the version, the user’s manual, the Disclaimer button and “Clear "
     "downloaded data”.")
phone("settings-2", "The bottom of Settings.", width=2.5)

page_break()

# ── 13 ───────────────────────────────────────────────────────────────────────
h1("13.  Using it offshore with no signal")
bullets([
    ("The app itself ", "opens with no signal once it has been opened online after installing."),
    ("Forecasts: ", "with no connection the app shows the last forecast it downloaded for a beach, "
     "and the status line says OFFLINE. Forecast a beach before you leave, while you have a "
     "signal."),
    ("Seabed surveys ", "are kept for six months, so a beach you have used opens quickly."),
    ("Map pictures ", "you have already looked at are kept, so the map works offline where you "
     "have been. Zoom around the area before you go."),
    ("Map colors ", "that cover the area around the beach are part of the forecast download."),
    ("This manual ", "is kept on the phone too, so it opens offshore."),
    ("Clear downloaded data ", "(Settings) frees the phone’s storage; you then need a "
     "connection to forecast again."),
])
note("Offline, the forecast is as old as its download: it gives no warning of new weather. Check "
     "for updates whenever you have a signal.")

# ── 14 ───────────────────────────────────────────────────────────────────────
h1("14.  Reading the surf: terms used in the app")
table(["Term", "Meaning"], [
    ["Swell", "Waves made by distant wind: long, regular and fast, carrying a lot of energy to "
              "the surf. A 12-second swell breaks much bigger than an 8-second swell of the same "
              "height offshore."],
    ["Wind waves", "Short, steep waves made by local wind: a choppy, confused surf."],
    ["Significant height", "The average of the highest third of the waves. Some waves will be "
                           "bigger: about 1 in 10 is 1.3 times as high, the biggest in an hour up "
                           "to 1.75 times."],
    ["Break line", "A line along the beach where waves break, usually over a sandbar or at the "
                   "beach itself (the shorebreak)."],
    ["Bar and trough", "A sandbar runs along many beaches. Waves break on it, re-form in the "
                       "deeper trough inside it, and break again near the beach."],
    ["Spilling", "The crest crumbles down the face: gentle, common on flat beaches and with "
                 "onshore wind."],
    ["Plunging", "The crest curls over and throws its lip forward: powerful and the most "
                 "dangerous for boats. Common on steeper bars and with offshore wind."],
    ["Collapsing / surging", "On steep beaches the wave collapses or surges up the beach, with a "
                             "strong backwash."],
    ["Sets and lulls", "Waves come in groups of bigger ones (sets) with calmer spells (lulls) "
                       "between. Time your passage for the lull."],
    ["Longshore current", "Waves arriving at an angle push water along the beach inside the surf "
                          "zone."],
    ["Rip current", "A narrow seaward current, often through a gap in the bar. The app estimates "
                    "how likely rips are; it cannot say where they are."],
], [1.7, 4.8])

page_break()

# ── 15 ───────────────────────────────────────────────────────────────────────
h1("15.  Where the data comes from, and limits")
table(["Data", "Source"], [
    ["Seabed and beach", "NOAA National Centers for Environmental Information. US coasts: CUDEM, "
                         "about 3 m cells, from lidar and surveys. Elsewhere: ETOPO 2022, about "
                         "450 m cells."],
    ["Sea, swell, tide, currents, water temperature", "Open-Meteo Marine forecast (DWD, ECMWF and "
                                                      "NOAA wave models; Météo-France "
                                                      "ocean model). CC BY 4.0."],
    ["Wind, visibility, rain, cloud, air temperature", "Open-Meteo weather forecast. CC BY 4.0."],
    ["Place search", "Open-Meteo geocoding."],
    ["Map", "Esri World Imagery (Esri, Maxar, Earthstar Geographics)."],
    ["Channel buoys (Estuary)", "NOAA ENC Direct: buoys and beacons from the electronic "
                                "navigational charts."],
], [2.2, 4.3])
para("The app follows each wave train from the forecast point in to the beach over the surveyed "
     "seabed: it bends toward the beach, grows in shallow water, and breaks by a standard random-"
     "wave model, so waves can break on a bar, re-form and break again. The breaker type comes "
     "from the bottom slope and the wave steepness, and the longshore current from the push of "
     "the breaking waves.")
h2("Limits")
bullets([
    ("Sandbars move ", "with every storm; the survey may be years old."),
    ("The seabed is treated as straight along the beach ", "at each profile. Headlands, reefs, "
     "jetties, piers and inlets bend and block waves in ways the app does not capture."),
    ("Tidal currents ", "are modeled only in Estuary mode, as an estimate from the tide; rip "
     "currents are not modeled. In a channel the waves are taken to travel along it, round its "
     "bends without losing height."),
    ("The forecast is a model ", "and can be wrong; local storms are not in it."),
    ("Thresholds and the surf rating ", "are the developer’s judgment, not calibrated rules."),
])

# ── 16 ───────────────────────────────────────────────────────────────────────
h1("16.  Troubleshooting")
table(["Problem", "What to do"], [
    ["“No shoreline found near this point”", "Zoom in and tap right on the water’s "
                                                      "edge, not on the land or out at sea."],
    ["“No wave forecast for this location”", "The wave models do not cover that water "
                                                      "(some lakes, rivers and enclosed bays)."],
    ["The beach faces the wrong way", "Set the offshore bearing in Settings and forecast again."],
    ["\u201cThis doesn\u2019t look like an inlet\u201d, or the wrong outer marker",
     "Tap in the channel itself. Set the seaward bearing in Settings so only chart buoys out "
     "that way are used, and forecast again."],
    ["The first forecast takes a long time", "It is downloading the seabed survey: up to about "
                                             "40 seconds on a slow connection. Later it is quick."],
    ["A map color says it is not available", "The forecast service may be busy (try again in a "
                                             "while), or the models do not cover that area."],
    ["OFFLINE on the status line", "There is no connection, so the last forecast downloaded is "
                                   "shown. Forecast again when you have a signal."],
    ["The map is grey", "No connection, and you have not looked at that area before."],
    ["The app does not show a change you expected", "Close it fully and open it again; updates "
                                                    "arrive when it is opened online."],
], [2.3, 4.2])
para("")
para("Copyright © 2026 N. Tesla, Inc. All rights reserved. The full disclaimer is shown the "
     "first time the app starts and can be read again from Settings.", color=GREY)

doc.core_properties.title = "Sea-Swell-Surf – User’s Manual for iPhone and Android"
doc.core_properties.author = ""
doc.save(OUT)
print("wrote", OUT)

if os.path.exists(SOFFICE):
    for fmt in ("doc:MS Word 97", "pdf"):
        subprocess.run([SOFFICE, "--headless", "--convert-to", fmt, "--outdir", ROOT, OUT],
                       check=True, capture_output=True, timeout=180)
        print("wrote", os.path.splitext(OUT)[0] + "." + fmt.split(":")[0])
