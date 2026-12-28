# SPDX-License-Identifier: GPL-3.0-only
"""Fokuskontrolle mit der Bahtinov-Maske: Wie weit liegt die mittlere Linie neben dem Schnittpunkt der beiden äußeren?

INDIGO kann das auch, aber nur mit verkleinertem Bildausschnitt und umgestelltem Autofokus-Verfahren, und ohne Vorzeichen.
Waid rechnet deshalb selbst aus einem gewöhnlichen Einzelbild und verstellt an der Kamera nichts.
Gerechnet wird in Zellen aus 2×2 Pixeln, so stört das Farbraster nicht. Ausgegeben werden Kamerapixel."""
import base64
import json
import math
import os
import subprocess
import sys
from array import array

if __name__ == "__main__":  # „python3 -I“ nimmt den eigenen Ordner nicht in den Suchpfad auf
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import helligkeit  # noqa: E402
import telescopius  # noqa: E402

HALB, MINDESTENS = 128, 48  # halber Ausschnitt in Zellen, und der kleinste, der noch reicht
FRIST = 90
KEINE = "Kein Muster der Bahtinov-Maske gefunden. Sitzt die Maske, und steht ein heller Stern im Bild? Bei schwachen Linien länger belichten."


def _mitte(werte):
    return sorted(werte)[len(werte) // 2]


def _stern(a, breite, hoehe):
    """Hellster Fleck, in Zellen. Blöcke aus 16×16 Pixeln, damit einzelne heiße Pixel nicht zählen."""
    rand, beste = 2 * MINDESTENS, (-math.inf, 0, 0)
    for y in range(rand, hoehe - rand - 16, 16):
        reihen = [a[(y + j) * breite:(y + j + 1) * breite] for j in (0, 3, 6, 9, 12, 15)]
        for x in range(rand, breite - rand - 16, 16):
            s = 0
            for r in reihen:
                s += sum(r[x:x + 16])
            if s > beste[0]:
                beste = s, x, y
    return beste[1] // 2 + 4, beste[2] // 2 + 4


def _wert(g, n, x, y):
    i, j = int(x), int(y)
    if x < 0 or y < 0 or i >= n - 1 or j >= n - 1:
        return 0.0
    fx, fy, k = x - i, y - j, j * n + i
    return (g[k] * (1 - fx) + g[k + 1] * fx) * (1 - fy) + (g[k + n] * (1 - fx) + g[k + n + 1] * fx) * fy


def _gerade(punkte):
    """Ausgleichsgerade durch (x, y, Gewicht), Ausreißer fallen weg. Ergibt Punkt, Winkel, Streuung und Anzahl."""
    p, erg = punkte, None
    for _ in range(4):
        s = sum(w for _, _, w in p)
        mx, my = sum(x * w for x, _, w in p) / s, sum(y * w for _, y, w in p) / s
        xx, yy, xy = sum((x - mx) ** 2 * w for x, _, w in p), sum((y - my) ** 2 * w for _, y, w in p), sum((x - mx) * (y - my) * w for x, y, w in p)
        t = .5 * math.atan2(2 * xy, xx - yy)
        ab = [(y - my) * math.cos(t) - (x - mx) * math.sin(t) for x, y, _ in punkte]
        streu = 1.4826 * _mitte([abs(v) for v in ab])
        neu = [q for q, v in zip(punkte, ab) if abs(v) < max(3 * streu, .3)]
        erg = mx, my, t % math.pi, streu, len(neu)
        if len(neu) < 8:
            break
        p = neu
    return erg


def messe(daten):
    """Versatz in Kamerapixeln mit Vorzeichen. Positiv: Die mittlere Linie liegt auf der Seite (−sin, cos) ihres Winkels (0 bis 180°)."""
    p = helligkeit.pixel(daten)
    a, breite, hoehe = p["a"], p["breite"], p["hoehe"]
    if p["tief"] != 1 or min(breite, hoehe) < 4 * MINDESTENS + 64:
        raise telescopius.Fehler("In diesem Bildformat kann Waid die Maske nicht auswerten.")
    sx, sy = _stern(a, breite, hoehe)

    def ausschnitt(cx, cy):
        h = min(HALB, cx, cy, breite // 2 - 1 - cx, hoehe // 2 - 1 - cy)
        if h < MINDESTENS:
            raise telescopius.Fehler("Der helle Stern liegt zu nah am Bildrand. Bitte weiter in die Mitte holen.")
        g = array("d")
        for y in range(cy - h, cy + h + 1):
            i = 2 * y * breite + 2 * (cx - h)
            o, u = a[i:i + 4 * h + 2], a[i + breite:i + breite + 4 * h + 2]
            g.extend(o[k] + o[k + 1] + u[k] + u[k + 1] for k in range(0, 4 * h + 2, 2))
        return h, 2 * h + 1, g

    for _ in range(3):  # Ausschnitt auf die Mitte des Sterns legen
        h, n, g = ausschnitt(sx, sy)
        grund = _mitte(g[::7])
        nah = [(g[y * n + x] - grund, x, y) for y in range(h - 30, h + 31) for x in range(h - 30, h + 31)]
        spitze = sorted(nah)[-5][0]
        hell = [q for q in nah if q[0] > .5 * spitze]
        if spitze <= 0 or not hell:
            raise telescopius.Fehler(KEINE)
        cx, cy = sum(x for _, x, _ in hell) / len(hell), sum(y for _, _, y in hell) / len(hell)
        dx, dy = round(cx) - h, round(cy) - h
        if not dx and not dy:
            break
        sx, sy = sx + dx, sy + dy
    # Glätten über 3×3 Zellen, dann stauchen, damit der helle Kern die Linien nicht erdrückt
    z = array("d", bytes(8 * n * n))
    for y in range(1, n - 1):
        o, m, u = g[(y - 1) * n:y * n], g[y * n:(y + 1) * n], g[(y + 1) * n:(y + 2) * n]
        s = [i + 2 * j + k for i, j, k in zip(o, m, u)]
        z[y * n + 1:(y + 1) * n - 1] = array("d", [(i + 2 * j + k) / 16 for i, j, k in zip(s, s[1:], s[2:])])
    innen = [z[y * n + x] for y in range(1, n - 1, 3) for x in range(1, n - 1, 3)]
    grund = _mitte(innen)
    rausch = max(.25, 1.4826 * _mitte([abs(v - grund) for v in innen]))
    if spitze < 60 * rausch:
        raise telescopius.Fehler(KEINE)
    norm = math.asinh(100)
    w = array("d", [math.asinh(100 * (v - grund) / spitze) / norm if v > grund else 0.0 for v in z])
    schwelle = math.asinh(100 * 4 * rausch / spitze) / norm
    kern = min(.2 * h, max(4, 2 * math.sqrt(sum(1 for q in nah if q[0] > .25 * spitze) / math.pi)))
    # Grob suchen: Jeder helle Punkt stimmt für alle Geraden, auf denen er liegt (Abstand rho vom Stern, Winkel in ganzen Grad).
    punkte = [(x - cx, y - cy, w[y * n + x]) for y in range(n) for x in range(n) if w[y * n + x] > schwelle and kern ** 2 < (x - cx) ** 2 + (y - cy) ** 2 < h * h]
    punkte = punkte[::len(punkte) // 5000 + 1]
    weit = int(.3 * h)
    felder = []
    for grad in range(180):
        c, s, f = math.cos(math.radians(grad)), math.sin(math.radians(grad)), [0.0] * (2 * weit + 3)
        for x, y, v in punkte:
            r = y * c - x * s
            if -weit < r < weit:
                f[round(r) + weit + 1] += v
        felder.append([i + j + k for i, j, k in zip(f, f[1:], f[2:])])
    # Gesucht sind drei scharfe Winkel, der mittlere mit gleichem Abstand zu beiden Nachbarn. Zählt, was über seine Umgebung ragt.
    stark = [max(f) for f in felder]
    spitz = [max(0.0, stark[i] - (stark[i - 5] + stark[i - 4] + stark[(i + 4) % 180] + stark[(i + 5) % 180]) / 4) for i in range(180)]
    weich = [max(spitz[i - 1], spitz[i], spitz[(i + 1) % 180]) for i in range(180)]
    _, m, d = max((spitz[m] + weich[m - d] + weich[(m + d) % 180] + min(spitz[m], weich[m - d], weich[(m + d) % 180]) * 3, m, d) for m in range(180) for d in range(8, 41))
    linien = []
    for ungefaehr in (m, m - d, m + d):
        grad = max((ungefaehr + i for i in (-1, 0, 1)), key=lambda g_: spitz[g_ % 180]) % 180
        t, r = math.radians(grad), felder[grad].index(stark[grad]) - weit
        linien.append((cx - r * math.sin(t), cy + r * math.cos(t), t, 9.0, 0))
    # Fein: quer zu jeder Linie die Mitte suchen, dann eine Gerade durchlegen. Wo sich zwei Linien nahe sind, wird ausgelassen.
    for halb, laengs in ((7, 3), (4, 2), (3, 2)):
        neu = []
        for li in linien:
            mx, my, t = li[:3]
            ux, uy = math.cos(t), math.sin(t)
            k = (cx - mx) * ux + (cy - my) * uy
            fx, fy = mx + k * ux, my + k * uy  # Fußpunkt beim Stern
            gut = []
            for schritt in range(int(1.2 * kern), int(.95 * h), 2):
                for strecke in (schritt, -schritt):
                    qx, qy = fx + strecke * ux, fy + strecke * uy
                    if any(abs((qy - o[1]) * math.cos(o[2]) - (qx - o[0]) * math.sin(o[2])) < halb + 2 for o in linien if o is not li):
                        continue
                    profil = [sum(_wert(w, n, qx + l_ * ux - q / 2 * uy, qy + l_ * uy + q / 2 * ux) for l_ in range(-laengs, laengs + 1)) / (2 * laengs + 1) for q in range(-2 * halb, 2 * halb + 1)]
                    unten = sorted(profil)[len(profil) // 4]
                    profil = [v - unten for v in profil]
                    top = max(profil)
                    i = profil.index(top)
                    if top < schwelle * .6 or i < 2 or i > len(profil) - 3:
                        continue
                    teil = [(max(0.0, profil[j] - .5 * top), j / 2 - halb) for j in range(max(0, i - 3), min(len(profil), i + 4))]
                    q = sum(v * j for v, j in teil) / sum(v for v, _ in teil)
                    gut.append((qx - q * uy, qy + q * ux, math.sqrt(top)))
            if len(gut) < 12:
                raise telescopius.Fehler(KEINE)
            neu.append(_gerade(gut))
        linien = neu

    def abstand(s, t):
        return (t - s + math.pi / 2) % math.pi - math.pi / 2

    # Die mittlere Linie liegt zwischen den beiden anderen, mit beinahe gleichem Winkel zu jeder.
    m = min(range(3), key=lambda i: sum(abs(abstand(linien[i][2], o[2])) for o in linien))
    mitte, (l1, l2) = linien[m], [o for i, o in enumerate(linien) if i != m]
    w1, w2 = (math.degrees(abstand(mitte[2], o[2])) for o in (l1, l2))
    if w1 * w2 >= 0 or abs(abs(w1) - abs(w2)) > 6 or not 5 < abs(w1) < 45 or min(o[4] for o in linien) < 12 or max(o[3] for o in linien) > 1.2:
        raise telescopius.Fehler(KEINE)
    # Ein ausgebrannter Kern schadet nicht, gemessen wird nur an den Linien. Dort dürfen es nur einzelne Zellen sein.
    voll, satt = .97 * p["voll"], 0
    for y in range(n):
        for x in range(n):
            if g[y * n + x] >= voll and math.hypot(x - cx, y - cy) > 1.2 * kern:
                i = 2 * (y + sy - h) * breite + 2 * (x + sx - h)
                satt += max(a[i], a[i + 1], a[i + breite], a[i + breite + 1]) >= voll
    det = math.sin(l2[2] - l1[2])
    t = ((l2[0] - l1[0]) * math.sin(l2[2]) - (l2[1] - l1[1]) * math.cos(l2[2])) / det
    px, py = l1[0] + t * math.cos(l1[2]), l1[1] + t * math.sin(l1[2])
    versatz = (mitte[1] - py) * math.cos(mitte[2]) - (mitte[0] - px) * math.sin(mitte[2])
    return {"versatz": round(2 * versatz, 3), "winkel": round(math.degrees(mitte[2]), 2), "seite": round((abs(w1) + abs(w2)) / 2, 2), "x": 2 * sx, "y": 2 * sy, "n": n, "satt": satt >= 12,
            "linien": [[round(v, 3) for v in o[:3]] for o in (mitte, l1, l2)], "schnitt": [round(px, 2), round(py, 2)],
            "bild": base64.b64encode(bytes(min(255, int(255 * v)) for v in w)).decode()}


def pruefe(pfad):
    """In einem eigenen Prozess, damit der Dienst derweil antwortet."""
    if not helligkeit.PFAD.fullmatch(pfad):
        raise telescopius.Fehler("INDIGO hat kein lesbares Bild geliefert.")
    try:
        e = subprocess.run([sys.executable, "-I", "-B", os.path.abspath(__file__), pfad], stdin=subprocess.DEVNULL, capture_output=True, timeout=FRIST, check=False)
        erg = json.loads(e.stdout)
    except (OSError, ValueError, subprocess.SubprocessError) as e:
        raise telescopius.Fehler(f"Die Auswertung ist gescheitert ({type(e).__name__}).")
    if "fehler" in erg:
        f = telescopius.Fehler(erg.pop("fehler"))
        f.zusatz = erg  # das Bild, damit man sieht, was die Kamera sieht
        raise f
    return erg


if __name__ == "__main__":
    os.nice(5)
    daten = None
    try:
        daten = helligkeit.hole(sys.argv[1])
        print(json.dumps(messe(daten)))
    except telescopius.Fehler as fehler:
        print(json.dumps({"fehler": str(fehler), **(helligkeit.uebersicht(daten) if daten else {})}))
