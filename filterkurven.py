#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-3.0-only
"""Baut waid/filterkurven.js aus den Kurven von https://tricx.de/filter-compare/ (Repository astroblogy).

Aufruf: python3 filterkurven.py ../astroblogy/assets/filter-app
"""
import json
import os
import sys

VON, BIS, GENAU = 390, 730, 0.4  # nm, nm, erlaubte Abweichung in Prozentpunkten


def bei(p, x):
    for (a, u), (b, v) in zip(p, p[1:]):
        if a <= x <= b:
            return u + (v - u) * (x - a) / (b - a) if b > a else v
    return 0.0


def duenne(p):
    """Lässt Punkte weg, die auf der Geraden zwischen ihren Nachbarn liegen (Douglas-Peucker)."""
    if len(p) < 3:
        return p
    a, b = p[0], p[-1]
    weit, i = max((abs(p[i][1] - bei([a, b], p[i][0])), i) for i in range(1, len(p) - 1))
    return [a, b] if weit <= GENAU else duenne(p[:i + 1])[:-1] + duenne(p[i:])


def main(ordner):
    kurven = {}
    for f in json.load(open(os.path.join(ordner, "filters-index.json"), encoding="utf-8"))["filters"]:
        d = json.load(open(os.path.join(ordner, f["dataUrl"]), encoding="utf-8"))
        mal = 100 if max(d["t"]) <= 1.5 else 1
        p = sorted({round(w, 2): max(0, t * mal) for w, t in zip(d["wl"], d["t"])}.items())
        p = [(VON, bei(p, VON))] + [x for x in p if VON < x[0] < BIS] + [(BIS, bei(p, BIS))]
        name = f["name"].replace("_", " ")
        if name.lower() not in (n.lower() for n in kurven):
            kurven[name] = [round(x, 1) for q in duenne(p) for x in q]
    ziel = os.path.join(os.path.dirname(os.path.abspath(__file__)), "waid", "filterkurven.js")
    with open(ziel, "w", encoding="utf-8") as f:
        f.write("// SPDX-License-Identifier: GPL-3.0-only\n/* Erzeugt von filterkurven.py, nicht von Hand ändern. Quelle: https://tricx.de/filter-compare/\n"
                "   Je Filter abwechselnd Wellenlänge in nm und Durchlass in %. */\nconst FILTERKURVEN={\n"
                + ",\n".join(json.dumps(n, ensure_ascii=False) + ":" + json.dumps(k, separators=(",", ":")) for n, k in sorted(kurven.items(), key=lambda x: x[0].lower())) + "};\n")
    print(len(kurven), "Kurven,", os.path.getsize(ziel), "Bytes")


if __name__ == "__main__":
    main(sys.argv[1])
