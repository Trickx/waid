# SPDX-License-Identifier: GPL-3.0-only
"""Erfundene Nacht für Tests und zum Ansehen des Nachtberichts. Aufruf: python3 tests/beispielnacht.py ORDNER, der wird STATE_DIRECTORY."""
import datetime, json, os, random, sys


def ereignisse(tag=(2026, 3, 14)):
    """Zwei Ziele, ein Flip, ein verlorener Leitstern, und am Ende von Hand abgebrochen, ohne zu parken."""
    zufall, l, uhr = random.Random(4), [], [datetime.datetime(*tag, 20, 40)]
    def e(art, sek=0, **was): uhr[0] += datetime.timedelta(seconds=sek); l.append({"zeit": uhr[0].astimezone().isoformat(timespec="seconds"), "art": art, **was})
    def fokus(gut=True): e("autofokus", 5, zustand="start", position=1200, temperatur=6.5); e("autofokus", 95, zustand="fertig" if gut else "fehler", position=1188, temperatur=6.4)
    def bilder(ziel, n, hfd, schlecht=()):
        for i in range(n):
            s = i in schlecht; g = hfd + i * .004 + zufall.gauss(0, .07) + s * 1.6; r = .55 + zufall.gauss(0, .05) + s * .9
            e("bild", 126, objekt=ziel, belichtung=120, hfd_px=round(g, 2), hfd_bogensekunden=round(g * 1.2, 2), sterne=int(1500 + zufall.gauss(0, 60)) // (3 if s else 1), himmel=round(820 - i * 2 + zufall.gauss(0, 5)), rms=round(r, 2), rms_ra=round(r * .7, 2), rms_dec=round(r * .7, 2), sensor=-10.0, fokus=1188, pier="West", datei=f"{ziel.replace(' ', '')}_{i + 1:03d}.fits")
    e("waid", zustand="gestartet"); e("indigo", 2, zustand="verbunden"); e("montierung", 1, zustand="geparkt"); e("kuehlung", 60, zustand="start", text="Kühlt auf −10 °C."); e("kuehlung", 900, zustand="fertig", text="−10 °C erreicht.")
    e("montierung", 30, zustand="entparkt"); e("montierung", 1, zustand="Nachführung an"); e("guiding", 60, zustand="start"); e("aufnahme_start", 20, was="Sequenz", objekt="M 81"); fokus(); bilder("M 81", 48, 2.4, (20, 21))
    e("stoerung", 35, kennung="stern", text="Seit 34 s keine Messung. Wolken oder Tau?"); e("entwarnung", 420, kennung="stern"); fokus(False); bilder("M 81", 12, 2.6)
    e("flip", 10, zustand="start"); e("guiding", 1, zustand="ende"); e("flip", 180, zustand="fertig"); e("guiding", 60, zustand="start"); e("objekt", 5, objekt="M 101"); fokus(); bilder("M 101", 55, 2.5, (40,))
    e("aufnahme_ende", 40, was="Sequenz", objekt="M 101", ergebnis="abgebrochen", minuten=300.0); e("guiding", 3, zustand="ende"); return l


def schreibe(ordner, tag=(2026, 3, 14)):
    os.makedirs(os.path.join(ordner, "ereignisse"), exist_ok=True)
    pfad = os.path.join(ordner, "ereignisse", "ereignisse_%04d-%02d-%02d.jsonl" % tag)
    with open(pfad, "w", encoding="utf-8") as f: f.writelines(json.dumps(x, ensure_ascii=False) + "\n" for x in ereignisse(tag))
    return pfad


if __name__ == "__main__":
    for t in ((2026, 3, 13), (2026, 3, 14)): print(schreibe(sys.argv[1], t))
